import Foundation

/// Buffers ActivitySessions in memory and POSTs them to the backend in
/// batches every 20s (plus an immediate flush on pause/quit). Never crashes
/// or blocks the sampling loop on network failure — a failed flush just
/// leaves the buffer for the next attempt.
final class APIClient {
    private let baseURL: URL
    private let apiKey: String
    private let deviceId: String
    private let deviceName: String
    private let flushInterval: TimeInterval = 20.0

    private var buffer: [ActivitySession] = []
    private var flushTimer: Timer?
    private let session = URLSession(configuration: .ephemeral)

    init(baseURL: URL = URL(string: "http://localhost:3001")!,
         apiKey: String = ProcessInfo.processInfo.environment["DONEVERSE_API_KEY"] ?? "dev-local-key") {
        self.baseURL = baseURL
        self.apiKey = apiKey
        self.deviceId = DeviceIdentity.persistentId()
        self.deviceName = Host.current().localizedName ?? "Unknown Mac"
    }

    func start() {
        let t = Timer(timeInterval: flushInterval, repeats: true) { [weak self] _ in
            self?.flush()
        }
        RunLoop.main.add(t, forMode: .common)
        flushTimer = t
    }

    func stop() {
        flushTimer?.invalidate()
        flushTimer = nil
        flush() // send whatever's buffered before going quiet
    }

    func enqueue(_ session: ActivitySession) {
        buffer.append(session)
    }

    /// Always sends a request on every flush interval, even with an empty
    /// `events` array — this IS the heartbeat. Sessions only close (and get
    /// enqueued) when the foreground app or idle-state changes, so a user
    /// sitting in one app for the whole interval would otherwise never send
    /// anything, and the backend would never update `last_seen` for them.
    func flush() {
        let batch = buffer
        buffer = []

        let body: [String: Any] = [
            "deviceId": deviceId,
            "deviceName": deviceName,
            "events": batch.map { $0.toJSONObject() }
        ]

        guard let data = try? JSONSerialization.data(withJSONObject: body) else {
            // Shouldn't happen with this payload shape, but don't lose the
            // batch silently if it somehow does — put it back for next time.
            buffer.insert(contentsOf: batch, at: 0)
            return
        }

        var request = URLRequest(url: baseURL.appendingPathComponent("/api/events"))
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue(apiKey, forHTTPHeaderField: "X-API-Key")
        request.httpBody = data

        let task = self.session.dataTask(with: request) { [weak self] _, response, error in
            if error != nil || (response as? HTTPURLResponse).map({ $0.statusCode >= 300 }) == true {
                // Backend unreachable or rejected the batch (e.g. not running
                // yet) — put the batch back so it goes out on the next flush
                // instead of silently disappearing.
                DispatchQueue.main.async {
                    self?.buffer.insert(contentsOf: batch, at: 0)
                }
            }
        }
        task.resume()
    }
}

/// Persists a UUID identifying this machine across agent restarts, so the
/// backend sees one continuous device rather than a new one every launch.
enum DeviceIdentity {
    static func persistentId() -> String {
        let dir = FileManager.default
            .homeDirectoryForCurrentUser
            .appendingPathComponent("Library/Application Support/DoneverseAgent")
        let file = dir.appendingPathComponent("device_id")

        if let existing = try? String(contentsOf: file, encoding: .utf8) {
            let trimmed = existing.trimmingCharacters(in: .whitespacesAndNewlines)
            if !trimmed.isEmpty { return trimmed }
        }

        let newId = UUID().uuidString
        try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        try? newId.write(to: file, atomically: true, encoding: .utf8)
        return newId
    }
}
