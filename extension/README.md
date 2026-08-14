# Doneverse Activity Bridge (Chrome extension)

Optional. Sends the active tab's domain and title to the local Doneverse
agent over [Chrome Native
Messaging](https://developer.chrome.com/docs/extensions/develop/concepts/native-messaging),
so browser-site categorization (YouTube, Netflix, etc.) is based on the
actual site instead of guessing from the window title. Without this
installed, the agent still works — it falls back to reading the browser
window's title via the macOS Accessibility API, same as before this existed
(see the main [README](../README.md)'s Known Limitations).

## What it sends

On tab activation, tab URL/title changes, and browser window focus changes:
`{ type, url, title, browserBundleId, timestampMs }`. That's it — no page
content, no keystrokes, no content scripts (this extension has none). The
full tab URL crosses the *local* native-messaging pipe to the agent, which
then strips it down to just a domain (no path/query/fragment) before
storing anything — see
[`NativeMessagingHost.normalizeToDomain`](../agent/Sources/DoneverseAgent/NativeMessagingHost.swift).

## Setup

This has three steps, in order: load the extension, register it with the
agent, restart Chrome. Skipping the order (e.g. restarting Chrome before
registering) just means restarting again — no harm either way.

### 1. Load the unpacked extension

1. Chrome → `chrome://extensions`
2. Enable **Developer mode** (top right)
3. **Load unpacked** → select this `extension/` folder
4. Copy the **ID** shown on the extension's card (a 32-character string like
   `abcdefghijklmnopabcdefghijklmnop`)

### 2. Register the native messaging host

From the `agent/` directory, with the agent already built (`swift build`):

```bash
cd agent
.build/debug/DoneverseAgent --setup-native-messaging <extension-id>
```

This writes `~/Library/Application Support/Google/Chrome/NativeMessagingHosts/com.doneverse.agent.json`,
pointing Chrome at `agent/native-host/doneverse-native-host.sh` (a small
wrapper that execs the agent binary with a marker flag — see that script's
comments) and scoping it to your extension's ID via `allowed_origins`.
Safe to re-run any time (e.g. after moving the repo, or after Chrome
assigns the extension a new ID because you reloaded it as unpacked again).

### 3. Restart Chrome completely

Quit Chrome fully (Cmd+Q — closing the window isn't enough) and reopen it.
Native messaging hosts are only picked up on a fresh browser start.

### Verify it's working

```bash
.build/debug/DoneverseAgent --check-native-messaging
```

Reports, in order: whether the host manifest exists, whether the registered
binary path is actually executable, what extension origin it's scoped to,
and whether any browser context has been received yet. Each failure mode
prints what to do about it. If everything's green but "no browser context
received yet" persists after you've actually switched tabs in Chrome, check
`chrome://extensions` → the extension's "service worker" link → console, for
`[doneverse]`-prefixed warnings (most commonly: the extension ID in the host
manifest doesn't match the current one, which happens silently from Chrome's
side — reloading an unpacked extension usually keeps the same ID, but not
always).

## Known limitations

- **Chromium-family only.** Safari and Firefox can't load a Chrome MV3
  extension at all — they're unaffected by this bridge either way and
  always use the AX title fallback.
- **Browser identification is a User-Agent Client Hints guess** (see
  `detectBrowserBundleId()` in `background.js`) — there's no direct API for
  "which browser app is this" from an extension. Good enough to distinguish
  Chrome/Edge/Brave/Opera, not foolproof for less common Chromium builds.
- **MV3 service worker lifecycle**: the worker (and its native messaging
  port) can be suspended after ~30s idle; the port is lazily recreated on
  the next tab/window event rather than kept alive artificially. This means
  the very first event after a worker wake-up carries the reconnect cost,
  not a functional gap.
- **Advisory, not authoritative**: the agent only trusts this bridge's data
  for ~12 seconds after the last event (see
  `ActivityMonitor.browserContextFreshnessWindow`) and only when it matches
  the actually-frontmost browser's bundle ID. Anything older, or from a
  different browser than the one currently focused, is ignored in favor of
  the AX title fallback.
