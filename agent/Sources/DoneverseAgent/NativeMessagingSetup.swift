import Foundation

/// `DoneverseAgent --setup-native-messaging <chrome-extension-id>` writes
/// (or overwrites) the Chrome Native Messaging host manifest so Chrome knows
/// how to launch our native messaging host for the extension. Idempotent —
/// safe to re-run after moving the repo or reloading the extension with a
/// new ID.
///
/// `DoneverseAgent --check-native-messaging` reports the status of every
/// precondition the bridge depends on, so a broken setup fails loud with an
/// actionable message instead of silently falling back forever with no
/// visible reason why.
enum NativeMessagingSetup {
    static let hostName = "com.doneverse.agent"

    static func run(extensionId: String) {
        guard isPlausibleExtensionId(extensionId) else {
            fail("'\(extensionId)' doesn't look like a Chrome extension ID (expected 32 lowercase a-p letters). " +
                 "Find it at chrome://extensions with Developer Mode on, after loading the unpacked extension.")
        }

        guard let wrapperScript = locateWrapperScript() else {
            fail("Couldn't find native-host/doneverse-native-host.sh relative to the current directory. " +
                 "Run this from the repo root or from agent/.")
        }
        // Chrome requires the host manifest's "path" to be executable.
        try? FileManager.default.setAttributes([.posixPermissions: 0o755], ofItemAtPath: wrapperScript.path)

        let manifestDir = FileManager.default
            .homeDirectoryForCurrentUser
            .appendingPathComponent("Library/Application Support/Google/Chrome/NativeMessagingHosts")
        do {
            try FileManager.default.createDirectory(at: manifestDir, withIntermediateDirectories: true)
        } catch {
            fail("Couldn't create \(manifestDir.path): \(error)")
        }

        let manifest: [String: Any] = [
            "name": hostName,
            "description": "Doneverse Agent bridge — forwards active-tab context from the Doneverse " +
                            "browser extension to the local menu bar agent.",
            "path": wrapperScript.path,
            "type": "stdio",
            "allowed_origins": ["chrome-extension://\(extensionId)/"]
        ]
        let manifestFile = manifestDir.appendingPathComponent("\(hostName).json")
        guard let data = try? JSONSerialization.data(withJSONObject: manifest, options: [.prettyPrinted, .sortedKeys]) else {
            fail("Couldn't encode host manifest JSON")
        }
        do {
            try data.write(to: manifestFile, options: .atomic)
        } catch {
            fail("Couldn't write \(manifestFile.path): \(error)")
        }

        print("✅ Wrote native messaging host manifest to \(manifestFile.path)")
        print("   path: \(wrapperScript.path)")
        print("   allowed_origins: chrome-extension://\(extensionId)/")
        print("")
        print("Restart Chrome completely (Cmd+Q, not just close the window) to pick this up.")
        print("Then run `DoneverseAgent --check-native-messaging` to verify the bridge is connected.")
    }

    static func healthCheck() {
        let manifestFile = FileManager.default
            .homeDirectoryForCurrentUser
            .appendingPathComponent("Library/Application Support/Google/Chrome/NativeMessagingHosts/\(hostName).json")

        print("Native messaging bridge health check")
        print("-------------------------------------")

        guard FileManager.default.fileExists(atPath: manifestFile.path) else {
            print("❌ Host manifest missing at \(manifestFile.path)")
            print("   Run: DoneverseAgent --setup-native-messaging <chrome-extension-id>")
            return
        }
        print("✅ Host manifest present at \(manifestFile.path)")

        guard let data = try? Data(contentsOf: manifestFile),
              let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any]
        else {
            print("❌ Host manifest is present but not valid JSON — delete it and re-run setup.")
            return
        }

        if let path = json["path"] as? String {
            if FileManager.default.isExecutableFile(atPath: path) {
                print("✅ Registered binary path is executable: \(path)")
            } else {
                print("❌ Registered binary path is missing or not executable: \(path)")
                print("   Re-run: DoneverseAgent --setup-native-messaging <chrome-extension-id>")
            }
        }

        if let origins = json["allowed_origins"] as? [String], let first = origins.first {
            print("ℹ️  Registered for extension origin: \(first)")
            print("   Double check this matches the ID shown at chrome://extensions — a mismatch fails")
            print("   silently from Chrome's side (the extension just never connects, no error dialog).")
        }

        if let context = BrowserContextStore.shared.currentIfFresh(maxAge: 3600) {
            let ageSeconds = Int(Date().timeIntervalSince(context.updatedAt))
            print("✅ Bridge has delivered data — last update \(ageSeconds)s ago " +
                  "(browser: \(context.browserBundleId), domain: \(context.domain ?? "n/a")).")
        } else {
            print("ℹ️  No browser context received yet (or it's over an hour old). Expected until the")
            print("   extension is loaded, Chrome is fully restarted, and a browser tab has focus.")
        }
    }

    private static func isPlausibleExtensionId(_ id: String) -> Bool {
        id.count == 32 && id.allSatisfy { $0.isLowercase && $0.isLetter }
    }

    /// Looks for the wrapper script relative to the current directory,
    /// covering both documented ways of running setup (`cd agent &&
    /// .build/debug/DoneverseAgent --setup-native-messaging ...` per the
    /// README, or from the repo root).
    private static func locateWrapperScript() -> URL? {
        let cwd = URL(fileURLWithPath: FileManager.default.currentDirectoryPath)
        let candidates = [
            cwd.appendingPathComponent("native-host/doneverse-native-host.sh"),
            cwd.appendingPathComponent("agent/native-host/doneverse-native-host.sh")
        ]
        return candidates.first { FileManager.default.fileExists(atPath: $0.path) }
    }

    private static func fail(_ message: String) -> Never {
        FileHandle.standardError.write(Data("❌ \(message)\n".utf8))
        exit(1)
    }
}
