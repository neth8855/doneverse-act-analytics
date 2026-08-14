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

### Running the backend tests (optional)

```bash
cd backend
npm test              # 8 tests, vitest
```

### Stopping everything

`Ctrl+C` in the backend and dashboard terminals; Quit from the agent's
menu bar item (or `Ctrl+C` in its terminal).

## Architecture

```
┌────────────────────┐   HTTP POST, batched every ~20s   ┌───────────────────────┐
│  macOS Menu Bar      │   X-API-Key auth                  │  Backend API           │
│  Agent (Swift)        ├────────────────────────────────────>  Node + TS, Express │
│                        │                                    │  + SQLite              │
│  5s sampling:          │                                    │  (better-sqlite3,      │
│   - foreground app     │                                    │   raw SQL)             │
│   - window title (opt) │                                    │                        │
│   - idle (60s thresh.) │                                    │  POST /api/events      │
│   - static categorizer │                                    │  GET  /api/devices     │
│  Session-aggregated,   │                                    │  GET  /api/devices/    │
│  buffered, batch-sent  │                                    │       :id/summary      │
└────────────────────┘                                    │  GET  /api/activity    │
                                                              │  GET  /api/overview    │
                                                              └───────────┬────────────┘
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
  change, *or* category change — so a YouTube detour inside an otherwise
  productive browsing session gets its own accurately-timed entry instead
  of being absorbed into it), app categorization (bundle-id based for
  native apps, window-title keyword matching for browsers), graceful
  Accessibility-permission degradation, buffered batched networking with
  heartbeat, persisted device identity across restarts.
- **Backend**: full schema, all 5 endpoints from the spec, API-key auth on
  the write path, partial-batch validation (one malformed event doesn't drop
  the rest of the batch), 8 passing tests (`npm test` in `backend/`).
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
  fixed.
- Not built: Chrome extension (explicitly deferred — see below).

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
  browsers specifically, the agent checks the window title (page title)
  against a curated list of distracting sites (YouTube, Netflix, Reddit,
  Instagram, TikTok, Twitch, Twitter/X, Facebook, Hulu, Disney+, Prime
  Video, HBO Max, 9GAG, Pinterest, BuzzFeed) — this is a substring-match
  heuristic on text, not a real site/URL classifier: a title that happens
  to contain one of those words for an unrelated reason would still be
  flagged "distracting", and any site not on the list reads as "neutral"
  regardless of how distracting it actually is. It also depends on
  Accessibility permission being granted (same as window titles generally)
  — without it, all browser activity falls back to "neutral". The accurate
  version of this is exactly what the Chrome extension (URL + active-tab
  access) would have solved — deliberately out of scope for this build.
- **Aggregation is computed on-read via SQL**, not pre-rolled-up. Fine at
  demo data volumes; would not scale to a real deployment with months of
  history per device.
- **npm audit flags some vulnerabilities** in transitive dependencies
  (mostly via `better-sqlite3`'s `prebuild-install` chain and older
  `recharts` deps). Not addressed — out of scope for a demo, would need
  attention before anything resembling production use.
- **Agent-side automated tests: none.** Given the 1-day budget, backend
  logic (higher density, easier to isolate) got the test investment; the
  agent was verified manually and via the end-to-end run described above,
  not with an XCTest suite.
- **Window titles require Accessibility permission**, which macOS won't
  grant non-interactively — first-run users need to explicitly approve it
  in System Settings for that one field; everything else works without it.

## What I'd improve with more time

- XCTest coverage for the agent (`ActivityMonitor`'s session-aggregation
  logic in particular — it's the trickiest state machine in the codebase
  and currently only manually verified).
- Real auth on the dashboard/read endpoints, not just the ingest path.
- Pre-aggregated hourly/daily rollup tables instead of computing on read,
  once data volume justifies it.
- The Chrome extension (active tab + domain tracking), which was explicitly
  scoped out to keep the required 3 components solid on a 1-day budget.
- A configurable categorization list instead of a hardcoded one (e.g. a
  small JSON file the backend serves and the agent/dashboard both read).
- Deploying the backend + dashboard somewhere reachable instead of
  local-only, once auth is in place to make that safe.
