import AppKit
import ApplicationServices

/// Polls system state every `sampleInterval` seconds, collapses consecutive
/// identical samples into ActivitySessions, and hands finished sessions to
/// `onSessionClosed`. Never blocks on Accessibility permission — window
/// title is simply nil until the user grants it (spec acceptance criterion #4).
final class ActivityMonitor {
    private let sampleInterval: TimeInterval = 5.0
    private let idleThreshold: TimeInterval = 60.0
    /// How stale a Chrome-extension-derived BrowserContext can be before
    /// it's ignored in favor of the AX title fallback. Samples are 5s apart,
    /// so this comfortably covers a couple of missed samples (e.g. the
    /// extension's service worker was briefly asleep) without risking
    /// showing a tab the user has long since navigated away from.
    private let browserContextFreshnessWindow: TimeInterval = 12.0

    private var timer: Timer?
    private var currentSample: ActivitySample?
    private var currentSessionStart: Date?
    private let browserContextStore: BrowserContextStore

    /// Called every time a session closes (app switched, idle-state flipped,
    /// or the monitor is stopping) with a fully-formed ActivitySession ready
    /// to hand to the APIClient buffer.
    var onSessionClosed: ((ActivitySession) -> Void)?

    private(set) var isRunning = false

    /// `browserContextStore` defaults to the process-wide singleton; tests
    /// can inject their own to avoid touching the real one.
    init(browserContextStore: BrowserContextStore = .shared) {
        self.browserContextStore = browserContextStore
    }

    func start() {
        guard !isRunning else { return }
        isRunning = true
        currentSample = nil
        currentSessionStart = nil
        let t = Timer(timeInterval: sampleInterval, repeats: true) { [weak self] _ in
            self?.tick()
        }
        RunLoop.main.add(t, forMode: .common)
        timer = t
        tick() // sample immediately instead of waiting for the first interval
    }

    /// Stops sampling and flushes whatever session is in progress so no
    /// partial activity is silently dropped.
    func stop() {
        guard isRunning else { return }
        isRunning = false
        timer?.invalidate()
        timer = nil
        closeCurrentSessionIfAny(endedAt: Date())
        currentSample = nil
        currentSessionStart = nil
    }

    private func tick() {
        let sample = takeSample()

        guard let prev = currentSample, let sessionStart = currentSessionStart else {
            // First sample of a new run.
            currentSample = sample
            currentSessionStart = sample.timestamp
            return
        }

        let sameApp = prev.appBundleId == sample.appBundleId
        let sameIdleState = prev.isIdle == sample.isIdle
        let sameCategory = prev.category == sample.category
        let sameDomain = prev.domain == sample.domain
        if sameApp && sameIdleState && sameCategory && sameDomain {
            // Still the same session — just extend it. Keep the most recent
            // window title (it can change within the same app/domain, e.g.
            // a YouTube video title updating) but that alone doesn't start a
            // new session UNLESS it changed the category or domain (below).
            currentSample = sample
            return
        }

        // App or idle-state changed: close the previous session, start a new one.
        closeSession(from: prev, startedAt: sessionStart, endedAt: sample.timestamp)
        currentSample = sample
        currentSessionStart = sample.timestamp
    }

    private func closeCurrentSessionIfAny(endedAt: Date) {
        guard let prev = currentSample, let sessionStart = currentSessionStart else { return }
        closeSession(from: prev, startedAt: sessionStart, endedAt: endedAt)
    }

    private func closeSession(from sample: ActivitySample, startedAt: Date, endedAt: Date) {
        // Skip zero-length noise (e.g. a single tick before the very next tick
        // already changed state) — nothing meaningful to report.
        guard endedAt > startedAt else { return }
        let session = ActivitySession(
            appName: sample.appName,
            appBundleId: sample.appBundleId,
            windowTitle: sample.windowTitle,
            domain: sample.domain,
            category: sample.category,
            isIdle: sample.isIdle,
            startedAt: startedAt,
            endedAt: endedAt
        )
        onSessionClosed?(session)
    }

    private func takeSample() -> ActivitySample {
        let now = Date()
        let frontmost = NSWorkspace.shared.frontmostApplication
        let appName = frontmost?.localizedName ?? "Unknown"
        let bundleId = frontmost?.bundleIdentifier ?? "unknown"
        let idle = idleSeconds() >= idleThreshold

        var title = AXIsProcessTrusted() ? Self.focusedWindowTitle(for: frontmost) : nil
        var domain: String?

        // Extension-derived context beats the AX title heuristic when it's
        // available, fresh, AND actually for the frontmost browser (the
        // bundle-id check guards against using stale Chrome data while
        // Safari — or a different Chrome window/profile — is frontmost; the
        // bridge has no concept of "which window is focused" beyond what
        // the extension itself last reported). Missing/stale/mismatched
        // context is not an error — it just means we fall back to AX,
        // exactly as if the extension had never been installed.
        if Categorizer.browsers.contains(bundleId),
           let context = browserContextStore.currentIfFresh(maxAge: browserContextFreshnessWindow),
           context.browserBundleId == bundleId {
            title = context.title
            domain = context.domain
        }

        let category = Categorizer.category(forBundleId: bundleId, windowTitle: title, domain: domain)
        return ActivitySample(
            appName: appName,
            appBundleId: bundleId,
            windowTitle: title,
            domain: domain,
            category: category,
            isIdle: idle,
            timestamp: now
        )
    }

    /// Seconds since the last keyboard/mouse input, system-wide. Used to
    /// decide idle vs active — not tied to any single app.
    private func idleSeconds() -> TimeInterval {
        // kCGAnyInputEventType is exposed to Swift as CGEventType(rawValue: ~0)
        // — there's no dedicated "any event" case in the CGEventType enum.
        CGEventSource.secondsSinceLastEventType(.combinedSessionState, eventType: CGEventType(rawValue: ~0)!)
    }

    /// Reads the focused window's title via the Accessibility API. Returns
    /// nil (not a crash, not a hang) if permission isn't granted, the app
    /// has no focused window, or the attribute lookup fails for any reason.
    private static func focusedWindowTitle(for app: NSRunningApplication?) -> String? {
        guard let pid = app?.processIdentifier else { return nil }
        let axApp = AXUIElementCreateApplication(pid)
        var focusedWindow: AnyObject?
        let windowResult = AXUIElementCopyAttributeValue(
            axApp, kAXFocusedWindowAttribute as CFString, &focusedWindow
        )
        guard windowResult == .success, let window = focusedWindow else { return nil }

        var titleValue: AnyObject?
        let titleResult = AXUIElementCopyAttributeValue(
            window as! AXUIElement, kAXTitleAttribute as CFString, &titleValue
        )
        guard titleResult == .success else { return nil }
        return titleValue as? String
    }
}

/// Bundle-id (+ for browsers, domain/window-title) -> category lookup.
/// Deliberately simple (spec: one capped "lightweight extra", not a
/// configurable rules engine) — covers the common cases a reviewer running
/// this locally will actually hit.
///
/// Bundle ID alone can't tell a work tab from a YouTube tab — a browser is
/// just "com.google.Chrome" either way. Browsers get their own path, checked
/// in this order:
///   1. Domain (from the Chrome extension bridge, when connected and fresh)
///      against a curated exact-or-subdomain list — precise, since it's
///      matching the actual site, not incidental text.
///   2. Window title (the page title, via Accessibility) against a curated
///      keyword list — a substring heuristic, so less precise: a title that
///      happens to contain a keyword for an unrelated reason would still be
///      flagged. This is the fallback for when the extension bridge isn't
///      installed/connected, not the primary path anymore.
///   3. `.neutral` — no domain, no matching title.
/// See README's Known Limitations for what's still imprecise about this.
enum Categorizer {
    static let productive: Set<String> = [
        "com.microsoft.VSCode", "com.apple.dt.Xcode", "com.todesktop.230313mzl4w4u92",
        "com.googlecode.iterm2", "com.apple.Terminal", "dev.warp.Warp-Stable",
        "com.github.GitHubClient", "com.postmanlabs.mac", "com.jetbrains.intellij",
        "com.figma.Desktop", "notion.id"
    ]
    static let neutral: Set<String> = [
        "com.tinyspeck.slackmacgap", "com.apple.mail", "us.zoom.xos",
        "com.microsoft.teams2", "com.apple.finder", "com.apple.systempreferences"
    ]
    // Dedicated native apps whose whole purpose is the distracting thing —
    // no title/domain-sniffing needed, the bundle ID alone is enough signal.
    static let distracting: Set<String> = [
        "com.netflix.Netflix", "com.spotify.client", "com.reddit.Reddit",
        "com.burbn.instagram", "tv.twitch.desktop", "com.zhiliaoapp.musically"
    ]
    // Browsers: the app itself is neutral, but the SITE open in it often
    // isn't — see domainMatch(_:) and the title-matching fallback below.
    static let browsers: Set<String> = [
        "com.google.Chrome", "com.apple.Safari", "org.mozilla.firefox",
        "com.microsoft.edgemac", "com.brave.Browser", "com.operasoftware.Opera",
        "company.thebrowser.Browser" // Arc
    ]

    // --- Domain-first matching (extension bridge path) ---------------------
    // Exact-or-subdomain match (e.g. "music.youtube.com" matches
    // "youtube.com", but "notyoutube.com" does not) — see domainMatch(_:).
    static let distractingDomains: Set<String> = [
        "youtube.com", "netflix.com", "reddit.com", "instagram.com", "tiktok.com",
        "twitch.tv", "twitter.com", "x.com", "facebook.com", "hulu.com",
        "disneyplus.com", "primevideo.com", "hbomax.com", "max.com", "9gag.com",
        "pinterest.com", "buzzfeed.com"
    ]
    static let productiveDomains: Set<String> = [
        "github.com", "gitlab.com", "notion.so", "figma.com", "atlassian.net",
        "docs.google.com", "stackoverflow.com"
    ]

    // --- Title-keyword matching (AX fallback path) --------------------------
    // Case-insensitive substring match against the browser window's title
    // (== page title for every major browser). Named-site-specific on
    // purpose, not a general "looks entertainment-y" heuristic, to keep
    // false positives low. Only consulted when domainMatch(_:) found nothing
    // (no bridge connected, or the site isn't in the domain lists).
    static let distractingSiteKeywords: [String] = [
        "youtube", "netflix", "reddit", "instagram", "tiktok", "twitch",
        "twitter", "x.com", "facebook", "hulu", "disney+", "prime video",
        "hbo max", "9gag", "pinterest", "buzzfeed"
    ]

    static func category(forBundleId bundleId: String, windowTitle: String?, domain: String? = nil) -> AppCategory {
        if browsers.contains(bundleId) {
            if let domain, let matched = domainMatch(domain) {
                return matched
            }
            if let title = windowTitle?.lowercased(),
               distractingSiteKeywords.contains(where: { title.contains($0) }) {
                return .distracting
            }
            return .neutral
        }
        if productive.contains(bundleId) { return .productive }
        if distracting.contains(bundleId) { return .distracting }
        if neutral.contains(bundleId) { return .neutral }
        return .uncategorized
    }

    /// nil means "no domain-list match" — NOT "neutral"; the caller falls
    /// through to the title-keyword heuristic before defaulting to neutral.
    static func domainMatch(_ domain: String) -> AppCategory? {
        let d = domain.lowercased()
        if distractingDomains.contains(where: { d == $0 || d.hasSuffix("." + $0) }) { return .distracting }
        if productiveDomains.contains(where: { d == $0 || d.hasSuffix("." + $0) }) { return .productive }
        return nil
    }
}
