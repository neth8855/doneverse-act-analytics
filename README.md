# Doneverse Mini Activity Analytics Platform

A small ActivTrak-like activity analytics system: a macOS menu-bar agent that
tracks foreground-app activity, a Node.js/TypeScript backend that ingests and
aggregates it, and a React dashboard that displays it. Built for the
Doneverse home assignment (`Doneverse Mini Activity Analytics Update.pdf`).

See [`AI_USAGE.md`](./AI_USAGE.md) for the real, unedited transcript of how
this was built with Claude Code — including a real bug it found and fixed
during end-to-end testing.

## Quick start

### Prerequisites

- macOS (the agent won't build/run on other platforms)
- Node.js 18+ (`node -v`)
- Swift 5.9+ — ships with Xcode Command Line Tools; if `swift --version`
  fails, run `xcode-select --install`

Each component (backend, agent, dashboard) runs in its own terminal tab/
window — you'll have 3 running at once. Start them in this order.

### Step 1 — Start the backend

The agent and dashboard both need it running first.

```bash
cd backend
npm install
npm run dev          # http://localhost:3001
```

Leave this running. You should see it log that it's listening on port 3001.

Optional: copy `.env.example` to `.env` to change the API key or port —
`cp .env.example .env`. The agent's default key matches the backend's
default (`dev-local-key`), so there's nothing to configure for a local demo.

### Step 2 — Build and run the desktop agent

In a new terminal:

```bash
cd agent
swift build
.build/debug/DoneverseAgent
```

A menu bar item appears (`● Tracking`). Click it for Pause/Resume, Open
Dashboard, and Quit.

First launch won't have Accessibility permission — window titles will be
`null` until you grant it via the menu item "Enable Window Titles…" (opens
System Settings ▸ Privacy & Security ▸ Accessibility). Everything else
(app tracking, idle detection, categorization) works immediately regardless.

### Step 3 — Start the dashboard

In another new terminal:

```bash
cd dashboard
npm install
npm run dev           # http://localhost:5173
```

Open `http://localhost:5173` in your browser. A device should appear
within ~20s (the agent's first flush interval). Use the app for a bit
(switch windows, let it idle) to see data populate the Overview and
Device Detail views.

### Verifying it's working

- Backend terminal shows incoming `POST /api/events` logs roughly every 20s.
- Dashboard's device list shows your Mac's hostname within ~20s of the
  agent starting.
- Clicking into a device shows the hourly chart and Recent Activity table
  filling in as you keep using your Mac.

### Step 4 (optional) — Browser extension for accurate site categorization

Without this, browser-site categorization (YouTube, Netflix, etc.) falls
back to a substring match on the window title via Accessibility, which
still works but is imprecise. Installing the extension makes it domain-based
instead — see [`extension/README.md`](./extension/README.md) for the full
setup (load unpacked, register the native messaging host, restart Chrome,
verify with `--check-native-messaging`). Entirely optional; nothing else in
the app depends on it.

### Running the backend tests (optional)

```bash
cd backend
npm test              # 17 tests, vitest
```

### Running the agent tests (optional)

```bash
cd agent
swift test
```

Requires a full **Xcode.app** install, not just Command Line Tools —
XCTest.framework isn't bundled with CLT alone. `swift build`/running the
agent itself never needs this; it's only `swift test`. If you only have CLT,
the test files are still there to read; the logic they cover was verified
against the real compiled binary during development (see `AI_USAGE.md`).

### Stopping everything

`Ctrl+C` in the backend and dashboard terminals; Quit from the agent's
menu bar item (or `Ctrl+C` in its terminal).

## Architecture

```
┌────────────────────┐                              ┌────────────────────┐
│  Chrome Extension    │  chrome.runtime.connectNative │  Native Messaging    │
│  (MV3, optional)      ├──────────────────────────────>  Host (same binary, │
│  tab/window events     │  length-prefixed JSON, stdin  │  spawned by Chrome) │
└────────────────────┘                              └──────────┬─────────┘
                                                                  │ writes
                                                                  ▼
┌────────────────────┐   HTTP POST, batched every ~20s   ┌───────────────────────┐
│  macOS Menu Bar      │   X-API-Key auth                  │  Backend API           │
│  Agent (Swift)        ├────────────────────────────────────>  Node + TS, Express │
│                        │                                    │  + SQLite              │
│  5s sampling:          │                                    │  (better-sqlite3,      │
│   - foreground app     │                                    │   raw SQL)             │
│   - window title (opt) │                                    │                        │
│   - browser domain     │◄── reads shared browser-context.json (~12s freshness) │
│     (extension, opt)   │                                    │  POST /api/events      │
│   - idle (60s thresh.) │                                    │  GET  /api/devices     │
│   - domain-first        │                                    │  GET  /api/devices/    │
│     categorizer         │                                    │       :id/summary      │
│  Session-aggregated,   │                                    │  GET  /api/activity    │
│  buffered, batch-sent  │                                    │  GET  /api/overview    │
└────────────────────┘                                    └───────────┬────────────┘
                                                                          │ GET, polled 7s
                                                                          ▼
                                                              ┌───────────────────────┐
                                                              │  Dashboard             │
                                                              │  React + TS + Vite     │
                                                              │  - Overview            │
                                                              │  - Device Detail +     │
                                                              │    hourly chart        │
                                                              └───────────────────────┘
```

The extension and its native messaging bridge are optional and additive —
the agent works exactly as before if neither is installed, just falling
back to the Accessibility window-title heuristic for browser categorization.

Full spec (schema, endpoint shapes, acceptance criteria, decisions and why)
is archived at `~/.gstack/projects/code-test-fullstack/specs/` — see
`AI_USAGE.md` for how it was produced.

### Why Swift for the agent

The assignment asks for "a lightweight, always-on native agent" and lets you
pick the language. On macOS, Swift has first-class access to exactly the
APIs this needs — `NSWorkspace` for the foreground app, the Accessibility
API for window titles, `CGEventSource` for system-wide idle time, and
`NSStatusItem` for a proper menu-bar presence — without FFI or a runtime.
Go or Rust would work but mean fighting bindings for things Swift gets for
free, for no benefit on a single-platform target.

### Why raw SQL over an ORM

better-sqlite3 with two hand-written tables and a handful of prepared
statements. Prisma would add a codegen step and a schema-first workflow for
a two-table demo — more setup than payoff at this scope, and the actual SQL
in `backend/src/server.ts` is short enough to read directly rather than
inferring it from generated types.

### Why polling instead of WebSockets

The dashboard polls every 7s. An admin analytics dashboard doesn't need
sub-second updates, and a WebSocket layer (connection lifecycle, auth over
the socket, reconnect handling) is real complexity this use case doesn't
need. `usePolling` in `dashboard/src/api.ts` is ~15 lines.

## What's completed

- **Agent**: menu bar UI (Tracking/Paused, Pause/Resume/Open Dashboard/Quit),
  5s sampling, idle detection, session-aggregation (collapses consecutive
  identical samples into one session, splitting on app change, idle-state
  change, category change, *or* domain change — so a YouTube detour inside
  an otherwise productive browsing session gets its own accurately-timed
  entry instead of being absorbed into it), domain-first app categorization
  (bundle-id based for native apps; for browsers, an exact-or-subdomain
  match against curated site lists when the browser extension bridge is
  connected and fresh, falling back to window-title keyword matching
  otherwise), graceful Accessibility-permission degradation, buffered
  batched networking with heartbeat, persisted device identity across
  restarts.
- **Browser extension + Native Messaging bridge** (optional): an MV3
  extension (`extension/`) reports active-tab domain/title on tab
  activation, tab updates, and window focus changes to a Native Messaging
  host built into the same agent binary (`--native-messaging-host`), which
  writes a small shared state file the menu bar agent reads each sample
  tick (advisory, ~12s freshness window, only trusted when it matches the
  actually-frontmost browser). Setup automation
  (`--setup-native-messaging <id>`) and a health check
  (`--check-native-messaging`) are built into the agent binary — see
  `extension/README.md`.
- **Backend**: full schema (now including a `domain` column, with an
  idempotent migration for databases created before this change), all 5
  endpoints from the spec, API-key auth on the write path, partial-batch
  validation (one malformed event doesn't drop the rest of the batch), 17
  passing tests (`npm test` in `backend/`).
- **Dashboard**: Overview (device list, active/idle totals, org-wide top
  apps bar chart, org-wide category donut chart) and Device Detail
  (per-device totals, hourly active/idle stacked chart, top apps bar
  chart, category donut chart), both polling live. Shared header with
  branding + a Today/7-days range toggle wired to the backend's `?range=`
  param. Recent Activity panel: filter by device/category/active-idle,
  sort by any column (click header), adjustable page size (10-100),
  pagination, and a live count + active/idle totals line for whatever the
  current filter matches.
- **Verified end-to-end**: the actual compiled agent binary running against
  the actual backend, not mocked — see `AI_USAGE.md` for a real bug this
  caught (heartbeat wasn't independent of session-closing) and how it was
  fixed, and for how the Native Messaging wire protocol was verified
  against the real binary (length-prefixed frame in, domain-normalized
  state file out).

## Known limitations

- **No Windows support.** macOS only, per the assignment's "does not have to
  support both platforms."
- **Read endpoints are unauthenticated.** Only `POST /api/events` requires
  `X-API-Key`; the dashboard's read endpoints are open on localhost. Fine for
  a local demo, not fine for anything beyond that — see below.
- **No deployment.** Everything runs locally. No hosted backend/dashboard.
- **No real user auth/login system** for the dashboard.
- **App categorization is a small hardcoded list**, not configurable or
  comprehensive — apps not in the list show as "uncategorized." For
  browsers, categorization now checks two signals in order:
  1. **Domain** (exact-or-subdomain match, e.g. "music.youtube.com" matches
     "youtube.com") — but only when the browser extension is installed,
     Chrome has been restarted since registering it, and the bridge's last
     update is under ~12s old for the *currently frontmost* browser. This
     is accurate (it's matching the real site), but still a small curated
     domain list (17 distracting, 7 productive), not comprehensive.
  2. **Window title keyword match** (fallback) — a curated list of
     distracting-site keywords (YouTube, Netflix, Reddit, Instagram,
     TikTok, Twitch, Twitter/X, Facebook, Hulu, Disney+, Prime Video, HBO
     Max, 9GAG, Pinterest, BuzzFeed) checked as a case-insensitive
     substring against the page title. This is what runs when the
     extension isn't installed (or hasn't reported anything fresh) — it's
     a substring heuristic on text, not a real classifier: a title that
     happens to contain one of those words for an unrelated reason would
     still be flagged "distracting". It also depends on Accessibility
     permission being granted — without it, and without the extension,
     browser activity falls back to "neutral".

  Either way, any site not on the relevant list reads as "neutral"
  regardless of how distracting it actually is — see `extension/README.md`
  for the extension's own limitations (Chromium-only, best-effort browser
  identification, MV3 service-worker lifecycle) and privacy notes (sends
  url/title/browser/timestamp only, over the local native-messaging pipe;
  the agent strips the URL down to a bare domain — no path, query string,
  or fragment — before it's ever written to disk or sent to the backend).
- **Aggregation is computed on-read via SQL**, not pre-rolled-up. Fine at
  demo data volumes; would not scale to a real deployment with months of
  history per device.
- **npm audit flags some vulnerabilities** in transitive dependencies
  (mostly via `better-sqlite3`'s `prebuild-install` chain and older
  `recharts` deps). Not addressed — out of scope for a demo, would need
  attention before anything resembling production use.
- **Agent-side automated tests cover the new categorization/bridge logic,
  not everything.** `agent/Tests/DoneverseAgentTests/` has XCTest coverage
  for `Categorizer`, `NativeMessagingHost`, and `BrowserContextStore` (29
  tests) — but `ActivityMonitor`'s session-aggregation state machine itself
  still isn't covered, and running `swift test` at all requires a full
  Xcode.app install (Command Line Tools alone don't bundle XCTest.framework
  on macOS). This machine only had CLT during development, so these tests
  were written and are believed correct by inspection plus a disposable
  self-test harness that exercised the same production functions directly
  through the compiled binary (see `AI_USAGE.md`) — not by a `swift test`
  run, which nobody with only CLT installed can do either.
- **Window titles require Accessibility permission**, which macOS won't
  grant non-interactively — first-run users need to explicitly approve it
  in System Settings for that one field; everything else works without it.

## What I'd improve with more time

- More XCTest coverage for the agent — `ActivityMonitor`'s session-
  aggregation logic (`tick()`'s state machine) still has no automated
  tests of its own; `Categorizer`, `NativeMessagingHost`, and
  `BrowserContextStore` now do (`agent/Tests/DoneverseAgentTests/`), but
  they need a full Xcode.app install to actually run (`swift test`) — see
  Known Limitations.
- Real auth on the dashboard/read endpoints, not just the ingest path.
- Pre-aggregated hourly/daily rollup tables instead of computing on read,
  once data volume justifies it.
- A persistent (rather than lazily-reconnected) native messaging Port —
  the current MV3 service-worker approach is correct but means the first
  event after each worker suspend/wake cycle pays a reconnect cost.
- A configurable categorization list instead of a hardcoded one (e.g. a
  small JSON file the backend serves and the agent/dashboard both read) —
  now doubly true with two lists (domain + title keyword) instead of one.
- Deploying the backend + dashboard somewhere reachable instead of
  local-only, once auth is in place to make that safe.
