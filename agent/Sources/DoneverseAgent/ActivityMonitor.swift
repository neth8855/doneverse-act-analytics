import AppKit
import ApplicationServices

/// Polls system state every `sampleInterval` seconds, collapses consecutive
/// identical samples into ActivitySessions, and hands finished sessions to
/// `onSessionClosed`. Never blocks on Accessibility permission — window
/// title is simply nil until the user grants it (spec acceptance criterion #4).
final class ActivityMonitor {
    private let sampleInterval: TimeInterval = 5.0
    private let idleThreshold: TimeInterval = 60.0

    private var timer: Timer?
    private var currentSample: ActivitySample?
    private var currentSessionStart: Date?

    /// Called every time a session closes (app switched, idle-state flipped,
    /// or the monitor is stopping) with a fully-formed ActivitySession ready
    /// to hand to the APIClient buffer.
    var onSessionClosed: ((ActivitySession) -> Void)?

    private(set) var isRunning = false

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
        if sameApp && sameIdleState && sameCategory {
            // Still the same session — just extend it. Keep the most recent
            // window title (it can change within the same app, e.g. tab
            // switches) but that doesn't start a new session UNLESS it
            // changed the category (see below).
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
        let title = AXIsProcessTrusted() ? Self.focusedWindowTitle(for: frontmost) : nil
        let category = Categorizer.category(forBundleId: bundleId, windowTitle: title)
        return ActivitySample(
            appName: appName,
            appBundleId: bundleId,
            windowTitle: title,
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

/// Bundle-id (+ for browsers, window-title) -> category lookup. Deliberately
/// simple (spec: one capped "lightweight extra", not a configurable rules
/// engine) — covers the common cases a reviewer running this locally will
/// actually hit.
///
/// Bundle ID alone can't tell a work tab from a YouTube tab — a browser is
/// just "com.google.Chrome" either way. Browsers get their own path: instead
/// of a flat category, the window title (the page title, when Accessibility
/// permission is granted) is checked against a curated list of distracting
/// sites. No permission / no matching title -> falls back to `.neutral`,
/// same as before this existed. This is a known-imprecise heuristic (a
/// title that happens to contain a keyword for an unrelated reason would
/// still be flagged) — the accurate version of this is the Chrome extension
/// this build deliberately doesn't include; see README's Known Limitations.
enum Categorizer {
    private static let productive: Set<String> = [
        "com.microsoft.VSCode", "com.apple.dt.Xcode", "com.todesktop.230313mzl4w4u92",
        "com.googlecode.iterm2", "com.apple.Terminal", "dev.warp.Warp-Stable",
        "com.github.GitHubClient", "com.postmanlabs.mac", "com.jetbrains.intellij",
        "com.figma.Desktop", "notion.id"
    ]
    private static let neutral: Set<String> = [
        "com.tinyspeck.slackmacgap", "com.apple.mail", "us.zoom.xos",
        "com.microsoft.teams2", "com.apple.finder", "com.apple.systempreferences"
    ]
    // Dedicated native apps whose whole purpose is the distracting thing —
    // no title-sniffing needed, the bundle ID alone is enough signal.
    private static let distracting: Set<String> = [
        "com.netflix.Netflix", "com.spotify.client", "com.reddit.Reddit",
        "com.burbn.instagram", "tv.twitch.desktop", "com.zhiliaoapp.musically"
    ]
    // Browsers: the app itself is neutral, but the SITE open in it often
    // isn't — see the title-matching path in category(forBundleId:windowTitle:).
    private static let browsers: Set<String> = [
        "com.google.Chrome", "com.apple.Safari", "org.mozilla.firefox",
        "com.microsoft.edgemac", "com.brave.Browser", "com.operasoftware.Opera",
        "company.thebrowser.Browser" // Arc
    ]
    // Case-insensitive substring match against the browser window's title
    // (== page title for every major browser). Named-site-specific on
    // purpose, not a general "looks entertainment-y" heuristic, to keep
    // false positives low.
    private static let distractingSiteKeywords: [String] = [
        "youtube", "netflix", "reddit", "instagram", "tiktok", "twitch",
        "twitter", "x.com", "facebook", "hulu", "disney+", "prime video",
        "hbo max", "9gag", "pinterest", "buzzfeed"
    ]

    static func category(forBundleId bundleId: String, windowTitle: String?) -> AppCategory {
        if browsers.contains(bundleId) {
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
}
