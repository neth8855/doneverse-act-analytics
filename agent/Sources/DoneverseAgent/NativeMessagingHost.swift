import Foundation

/// Implements the host side of Chrome's Native Messaging wire protocol: each
/// message is a 4-byte little-endian length prefix followed by that many
/// bytes of UTF-8 JSON, read from stdin (see
/// https://developer.chrome.com/docs/extensions/develop/concepts/native-messaging).
///
/// This runs as a *separate, short-lived* process from the long-running menu
/// bar agent: Chrome itself spawns `DoneverseAgent --native-messaging-host`
/// (via the wrapper script registered in the host manifest — see
/// NativeMessagingSetup) whenever the extension calls
/// `chrome.runtime.connectNative`, and kills it when that connection ends.
/// See BrowserContext.swift for how state crosses that process boundary.
enum NativeMessagingHost {
    /// Chrome caps a single native message at 1MB; matching that here means
    /// a corrupt/adversarial length prefix gets rejected immediately instead
    /// of attempting to allocate or read something absurd.
    private static let maxFrameBytes = 1 * 1024 * 1024

    static func run() {
        log("started, pid=\(ProcessInfo.processInfo.processIdentifier), argv=\(CommandLine.arguments)")
        let stdin = FileHandle.standardInput

        while true {
            guard let lengthData = readExactly(4, from: stdin) else {
                log("stdin closed (Chrome disconnected) — exiting cleanly")
                return
            }
            let length = decodeLength(lengthData)
            guard length > 0, length <= maxFrameBytes else {
                log("frame length \(length) out of bounds — can't safely resync mid-stream, closing connection")
                // Native messaging has no frame delimiter besides the length
                // prefix, so a corrupt length means we no longer know where
                // the next real frame starts. Treat as fatal for *this*
                // connection (not the process) — returning just ends run(),
                // Chrome will spawn a fresh host process next time.
                return
            }
            guard let payload = readExactly(length, from: stdin) else {
                log("stdin closed mid-frame — exiting")
                return
            }
            handle(payload)
        }
    }

    /// Decodes and stores one frame. Never throws, never crashes the
    /// process on malformed input — a bad frame is just dropped and logged
    /// (graceful degradation requirement: a flaky/misbehaving extension
    /// build must not take down the bridge for the next frame).
    static func handle(_ payload: Data) {
        guard let event = try? JSONDecoder().decode(NativeBrowserEvent.self, from: payload) else {
            log("dropped malformed/undecodable frame (\(payload.count) bytes)")
            return
        }
        guard let context = normalize(event) else {
            log("dropped event missing required fields (type=\(event.type ?? "?"))")
            return
        }
        BrowserContextStore.shared.write(context)
    }

    /// Builds a BrowserContext from a raw event, normalizing the URL down to
    /// just a domain — no path/query/fragment, per the privacy requirement —
    /// and handling non-http(s) schemes (chrome://, about:, file://) by
    /// treating them as domain-less rather than mis-parsing.
    static func normalize(_ event: NativeBrowserEvent) -> BrowserContext? {
        guard let browserBundleId = event.browserBundleId, !browserBundleId.isEmpty else { return nil }
        let title = event.title ?? ""
        let domain = event.url.flatMap { normalizeToDomain($0) }
        let ts = event.timestampMs ?? Int64(Date().timeIntervalSince1970 * 1000)
        return BrowserContext(browserBundleId: browserBundleId, domain: domain, title: title, updatedAtMs: ts)
    }

    /// Safe URL -> domain. Returns nil (never throws/traps) for anything
    /// that isn't a well-formed http(s) URL with a host — chrome://newtab,
    /// about:blank, file://, data:, or outright garbage all fall back to
    /// nil rather than guessing. Strips a leading "www." so
    /// "www.youtube.com" and "youtube.com" match the same category.
    static func normalizeToDomain(_ urlString: String) -> String? {
        guard let components = URLComponents(string: urlString),
              let scheme = components.scheme?.lowercased(),
              scheme == "http" || scheme == "https",
              var host = components.host?.lowercased(), !host.isEmpty
        else { return nil }
        if host.hasPrefix("www.") { host.removeFirst(4) }
        return host
    }

    // MARK: - stdin framing

    private static func decodeLength(_ data: Data) -> Int {
        // Manual little-endian byte composition rather than
        // `withUnsafeBytes { $0.load(as: UInt32.self) }` — Data's backing
        // buffer isn't guaranteed 4-byte aligned, and `load(as:)` requires
        // alignment; this is correct regardless.
        data.withUnsafeBytes { raw -> Int in
            let b = raw.bindMemory(to: UInt8.self)
            let value = UInt32(b[0]) | (UInt32(b[1]) << 8) | (UInt32(b[2]) << 16) | (UInt32(b[3]) << 24)
            return Int(value)
        }
    }

    private static func readExactly(_ count: Int, from handle: FileHandle) -> Data? {
        var buffer = Data(capacity: count)
        while buffer.count < count {
            let chunk = handle.readData(ofLength: count - buffer.count)
            if chunk.isEmpty { return nil } // EOF before we got everything we needed
            buffer.append(chunk)
        }
        return buffer
    }

    private static func log(_ message: String) {
        FileHandle.standardError.write(Data("[native-host] \(message)\n".utf8))
    }
}
