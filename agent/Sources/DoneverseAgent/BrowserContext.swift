import Foundation

/// Advisory, time-bound context about the active browser tab, sourced from
/// the Chrome extension via Native Messaging. "Advisory" because it can go
/// stale (tab closed, window lost focus, extension/Chrome not running) —
/// callers must always check freshness before trusting it (see
/// `BrowserContextStore.currentIfFresh`); there's no push-invalidation.
struct BrowserContext: Codable, Equatable {
    let browserBundleId: String
    /// Normalized domain only — see NativeMessagingHost.normalizeToDomain.
    /// nil for tabs where a domain doesn't make sense (chrome://, about:,
    /// file://) or couldn't be parsed.
    let domain: String?
    let title: String
    let updatedAtMs: Int64

    var updatedAt: Date { Date(timeIntervalSince1970: Double(updatedAtMs) / 1000) }
}

/// Raw event shape sent by the extension's background service worker over
/// Native Messaging (see extension/background.js). Deliberately permissive
/// (everything but `type` optional) — a malformed or partial payload should
/// be skippable, not fatal. See NativeMessagingHost.normalize(_:).
struct NativeBrowserEvent: Codable {
    let type: String?          // "tab_activated" | "tab_updated" | "window_focus_changed"
    let url: String?
    let title: String?
    let browserBundleId: String?
    let timestampMs: Int64?
    let windowFocused: Bool?
}

/// Thread-safe cache of the latest BrowserContext, backed by a small JSON
/// file on disk. The file (not just in-memory state) is what actually
/// matters here: the Native Messaging host process (spawned and killed by
/// Chrome per-connection, see NativeMessagingHost.swift) and the long-running
/// menu bar agent process (ActivityMonitor) are two *separate* OS processes,
/// both invocations of the same `DoneverseAgent` binary — an in-memory-only
/// singleton would only ever be visible to whichever one wrote it. The file
/// is the actual bridge; the in-memory `cached` value just saves a redundant
/// disk read when read and write happen to land in the same process.
final class BrowserContextStore {
    static let shared = BrowserContextStore()

    static let defaultStateFile: URL =
        FileManager.default
            .homeDirectoryForCurrentUser
            .appendingPathComponent("Library/Application Support/DoneverseAgent/browser-context.json")

    private let lock = NSLock()
    private var cached: BrowserContext?
    private let stateFile: URL

    /// `stateFile` is injectable so tests can point at a scratch location
    /// instead of the real one under the user's Application Support
    /// directory (which the user's actual running agent may also be
    /// reading/writing).
    init(stateFile: URL = BrowserContextStore.defaultStateFile) {
        self.stateFile = stateFile
        try? FileManager.default.createDirectory(
            at: stateFile.deletingLastPathComponent(), withIntermediateDirectories: true
        )
    }

    /// Called by the native messaging host process on every valid frame.
    func write(_ context: BrowserContext) {
        lock.lock()
        cached = context
        lock.unlock()

        guard let data = try? JSONEncoder().encode(context) else { return }
        // Atomic write (temp file + rename) so a concurrent reader in the
        // other process never sees a half-written file.
        let tmp = stateFile.appendingPathExtension("tmp-\(UUID().uuidString)")
        do {
            try data.write(to: tmp, options: .atomic)
            _ = try FileManager.default.replaceItemAt(stateFile, withItemAt: tmp)
        } catch {
            try? FileManager.default.removeItem(at: tmp)
            FileHandle.standardError.write(Data("[native-host] failed to persist browser context: \(error)\n".utf8))
        }
    }

    /// Called by ActivityMonitor (typically a different process instance
    /// than whatever last called `write`) on every sample tick. Always
    /// re-reads from disk rather than trusting `cached` — samples are 5s
    /// apart so the disk read is negligible, and it guarantees a reader
    /// never serves data left over from a previous bridge connection in
    /// its own process's memory.
    func currentIfFresh(maxAge: TimeInterval, now: Date = Date()) -> BrowserContext? {
        guard let data = try? Data(contentsOf: stateFile),
              let context = try? JSONDecoder().decode(BrowserContext.self, from: data)
        else { return nil }
        guard now.timeIntervalSince(context.updatedAt) <= maxAge else { return nil }
        return context
    }
}
