import AppKit

// Argv dispatch: the same compiled binary serves three roles depending on
// how it's invoked --
//   (no args)                                  -> menu bar app (below)
//   --native-messaging-host                     -> Chrome spawns this via the
//                                                   wrapper script registered
//                                                   in the host manifest;
//                                                   reads stdin, never touches
//                                                   NSApplication/AppKit UI
//   --setup-native-messaging <extension-id>      -> writes the host manifest
//   --check-native-messaging                     -> prints bridge status
// This must run before NSApplication.shared/app.run() below, and must exit()
// rather than fall through, since the host-mode process has no menu bar UI
// to run.
let arguments = CommandLine.arguments

if arguments.contains("--native-messaging-host") {
    NativeMessagingHost.run()
    exit(0)
}

if let flagIndex = arguments.firstIndex(of: "--setup-native-messaging") {
    guard arguments.count > flagIndex + 1 else {
        FileHandle.standardError.write(Data("Usage: DoneverseAgent --setup-native-messaging <chrome-extension-id>\n".utf8))
        exit(1)
    }
    NativeMessagingSetup.run(extensionId: arguments[flagIndex + 1])
    exit(0)
}

if arguments.contains("--check-native-messaging") {
    NativeMessagingSetup.healthCheck()
    exit(0)
}

/// Entry point + menu bar UI. Runs as an accessory app (no Dock icon, no
/// main window) — the NSStatusItem in the menu bar IS the app's visible
/// presence, satisfying the brief's "must be visible and easy to stop or
/// pause" requirement.
final class AppDelegate: NSObject, NSApplicationDelegate {
    private var statusItem: NSStatusItem!
    private let monitor = ActivityMonitor()
    private let apiClient = APIClient()

    private var isPaused = false {
        didSet { updateStatusItemTitle() }
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        NSApp.setActivationPolicy(.accessory)

        statusItem = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
        updateStatusItemTitle()

        let menu = NSMenu()
        menu.addItem(withTitle: "Pause/Resume", action: #selector(togglePause), keyEquivalent: "")
        menu.addItem(withTitle: "Open Dashboard", action: #selector(openDashboard), keyEquivalent: "")
        if !AXIsProcessTrusted() {
            menu.addItem(NSMenuItem.separator())
            menu.addItem(withTitle: "Enable Window Titles…", action: #selector(openAccessibilitySettings), keyEquivalent: "")
        }
        menu.addItem(NSMenuItem.separator())
        menu.addItem(withTitle: "Quit", action: #selector(quit), keyEquivalent: "q")
        for item in menu.items { item.target = self }
        statusItem.menu = menu

        monitor.onSessionClosed = { [weak self] session in
            self?.apiClient.enqueue(session)
        }
        monitor.start()
        apiClient.start()
    }

    func applicationWillTerminate(_ notification: Notification) {
        monitor.stop()
        apiClient.stop()
    }

    @objc private func togglePause() {
        isPaused.toggle()
        if isPaused {
            monitor.stop()
        } else {
            monitor.start()
        }
    }

    @objc private func openDashboard() {
        if let url = URL(string: "http://localhost:5173") {
            NSWorkspace.shared.open(url)
        }
    }

    @objc private func openAccessibilitySettings() {
        if let url = URL(string: "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility") {
            NSWorkspace.shared.open(url)
        }
    }

    @objc private func quit() {
        NSApp.terminate(nil)
    }

    private func updateStatusItemTitle() {
        statusItem.button?.title = isPaused ? "⏸ Paused" : "● Tracking"
    }
}

let app = NSApplication.shared
let delegate = AppDelegate()
app.delegate = delegate
app.run()
