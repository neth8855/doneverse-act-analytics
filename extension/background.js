// Doneverse Activity Bridge — MV3 background service worker.
//
// Watches the active tab's URL/title and window focus, and forwards a small
// event to the local Doneverse agent's Native Messaging host (see
// agent/Sources/DoneverseAgent/NativeMessagingHost.swift) on:
//   - tab activation      (chrome.tabs.onActivated)
//   - tab URL/title updates (chrome.tabs.onUpdated)
//   - window focus changes  (chrome.windows.onFocusChanged)
//
// Sends metadata only — url, title, a browser identifier, and a timestamp.
// Never page content, never keystrokes, never anything from a content
// script (this extension has no content scripts at all). The agent itself
// is responsible for stripping the URL down to just a domain before
// persisting anything (see NativeMessagingHost.normalizeToDomain) — this
// script sends the full tab URL over the *local* native messaging pipe,
// which never leaves the machine.
//
// Native messaging port lifecycle: MV3 service workers can be suspended
// after ~30s of inactivity, which tears down any open native messaging
// Port along with it. Rather than fight that with keep-alive tricks,
// `getPort()` just lazily (re)creates the port on demand — cheap, and every
// listener below only runs because the worker was *just* woken up by a real
// browser event, so there's always something fresh to send right after
// reconnecting.

const HOST_NAME = "com.doneverse.agent";

let port = null;

function getPort() {
  if (port) return port;
  try {
    port = chrome.runtime.connectNative(HOST_NAME);
    port.onDisconnect.addListener(() => {
      // Expected on every worker suspend, and also the normal signal that
      // the native host isn't installed/registered yet — not worth
      // surfacing as an error beyond a console log a developer can check.
      if (chrome.runtime.lastError) {
        console.debug("[doneverse] native host disconnected:", chrome.runtime.lastError.message);
      }
      port = null;
    });
  } catch (err) {
    console.warn("[doneverse] connectNative failed — is the host manifest installed? (see extension/README.md)", err);
    port = null;
  }
  return port;
}

function send(type, tab, extra = {}) {
  if (!tab || !tab.url) return;
  const p = getPort();
  if (!p) return; // no bridge available — agent falls back to its own AX title heuristic, nothing lost
  const message = {
    type,
    url: tab.url,
    title: tab.title || "",
    browserBundleId: detectBrowserBundleId(),
    timestampMs: Date.now(),
    ...extra
  };
  try {
    p.postMessage(message);
  } catch (err) {
    console.warn("[doneverse] failed to post native message:", err);
    port = null; // force a reconnect attempt next time
  }
}

// There's no direct API for "which browser app am I" from a service worker
// with no content scripts. Approximating from User-Agent Client Hints
// brand data is good enough to tell the Chromium-family browsers this
// extension can even load into apart — Safari and Firefox can't load a
// Chrome MV3 extension at all, so they're out of scope for this bridge by
// construction, not something this needs to detect.
function detectBrowserBundleId() {
  const brands = (navigator.userAgentData && navigator.userAgentData.brands) || [];
  const names = brands.map(b => b.brand);
  if (names.some(n => n.includes("Edge"))) return "com.microsoft.edgemac";
  if (names.some(n => n.includes("Brave"))) return "com.brave.Browser";
  if (names.some(n => n.includes("Opera"))) return "com.operasoftware.Opera";
  return "com.google.Chrome"; // default — covers Chrome itself and any unrecognized Chromium brand
}

function activeTabInWindow(windowId) {
  return chrome.tabs.query({ active: true, windowId }).then(tabs => tabs[0]);
}

chrome.tabs.onActivated.addListener(async (activeInfo) => {
  const tab = await chrome.tabs.get(activeInfo.tabId).catch(() => null);
  send("tab_activated", tab);
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (!tab.active) return;
  if (changeInfo.url || changeInfo.title || changeInfo.status === "complete") {
    send("tab_updated", tab);
  }
});

chrome.windows.onFocusChanged.addListener(async (windowId) => {
  if (windowId === chrome.windows.WINDOW_ID_NONE) return; // focus left the browser entirely
  const tab = await activeTabInWindow(windowId).catch(() => null);
  send("window_focus_changed", tab, { windowFocused: true });
});
