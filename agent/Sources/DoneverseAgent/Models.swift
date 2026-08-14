import Foundation

/// One collapsed session of foreground-app activity: the app stayed the same
/// (and idle-state, category, and domain stayed the same) from `startedAt`
/// to `endedAt`.
struct ActivitySession {
    let appName: String
    let appBundleId: String
    let windowTitle: String?
    /// Normalized site domain (e.g. "youtube.com"), when this session was a
    /// browser and either the Chrome extension bridge or the window-title
    /// heuristic could determine one. Never a full URL — no path, query
    /// string, or fragment (privacy: see NativeMessagingHost.normalizeToDomain).
    let domain: String?
    let category: AppCategory
    let isIdle: Bool
    let startedAt: Date
    let endedAt: Date

    /// Matches the backend's POST /api/events payload shape exactly
    /// (epoch-milliseconds, not ISO8601, to match the `activity_events`
    /// table's INTEGER timestamp columns).
    func toJSONObject() -> [String: Any] {
        [
            "appName": appName,
            "appBundleId": appBundleId,
            "windowTitle": windowTitle as Any,
            "domain": domain as Any,
            "category": category.rawValue,
            "isIdle": isIdle,
            "startedAt": Int64(startedAt.timeIntervalSince1970 * 1000),
            "endedAt": Int64(endedAt.timeIntervalSince1970 * 1000)
        ]
    }
}

enum AppCategory: String {
    case productive
    case neutral
    case distracting
    case uncategorized
}

/// A single 5s poll of system state, before session-aggregation collapses
/// consecutive identical samples into an ActivitySession. `category` (and,
/// for browsers, `domain`) is computed at sample time (not left for
/// session-close time) so that a session boundary can be drawn on a change
/// to either, not just an app/idle-state change — see ActivityMonitor.tick().
struct ActivitySample {
    let appName: String
    let appBundleId: String
    let windowTitle: String?
    let domain: String?
    let category: AppCategory
    let isIdle: Bool
    let timestamp: Date
}
