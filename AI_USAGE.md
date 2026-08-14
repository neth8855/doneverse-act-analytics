# AI Usage Log

Real transcript of building this with Claude Code, captured as it happened —
not a summary written after the fact. Started before any code was written.

Tool used: Claude Code (Anthropic), model Sonnet 5, via the gstack skill suite
(`/plan-ceo-review` → `/spec`).

---

## Session start — figuring out what "the plan" even was

I invoked `/plan-ceo-review` (a strategic plan-review skill) out of habit,
expecting it to review an existing implementation plan. Claude checked the
repo and found: not a git repo, no code, no plan — just a PDF
(`Doneverse Mini Activity Analytics Update.pdf`) and an unrelated template
folder. It stopped and asked me directly what I actually wanted reviewed,
rather than inventing a plan to review. I told it: the PDF.

Claude read the PDF (it's the home-assignment brief itself, not a plan I'd
written) and correctly called out the mismatch: `/plan-ceo-review` reviews an
existing plan against git history; here there was no plan yet. It offered
three paths (run `/spec` to build a real plan, run `/office-hours` to
brainstorm first, or point it at a plan I already had). I chose `/spec`.

**Where I stepped in:** Claude could have just barreled ahead and improvised
an implementation plan under the CEO-review skill. Instead it flagged the
mismatch and asked — I confirmed that was the right call.

## Scoping the build (`/spec` Phase 1–3)

Claude read the brief and, instead of re-asking me things the brief already
answered (who/what/why), it stated its understanding of those and moved
straight to the decisions the brief deliberately leaves open. It also flagged
that `/spec`'s default flow (file a GitHub issue, maybe spawn a background
agent) was heavier process than a solo take-home needs, and asked me to
confirm I wanted the full process anyway. I said yes.

It then asked a batched set of AskUserQuestion prompts, each with concrete
recommendations and honest tradeoffs (not just "pick one"):

- **OS target:** macOS (my choice — I'm developing on a Mac, so I can
  actually test the agent live instead of guessing).
- **Agent language:** Swift, over Go/Rust/C#. Claude's stated reasoning: best
  native OS API ergonomics on macOS (NSWorkspace, Accessibility API,
  CGEventSource for idle detection) and signals intentional platform choice
  to a reviewer. I agreed — Rust/Go would've meant fighting FFI for things
  Swift gets natively.
- **Chrome extension:** skip. Claude's reasoning: the brief says the agent is
  "the most important part" and explicitly rewards quality over quantity; a
  4th shallow component on a 1-day budget was the wrong trade. I agreed.
- **Timebox:** ~1 day. This became the constraint Claude used to push back on
  scope creep for the rest of the session.
- **Deployment:** local-only (no hosted backend/dashboard) — all budget goes
  to the 3 required components instead of infra/deploy plumbing.
- **API auth:** simple shared-secret header on the ingest endpoint. Claude
  explicitly called out "no auth at all" as a real option too, but flagged
  that an open ingestion endpoint — even locally — is the kind of thing a
  reviewer evaluating judgment might flag, so the shared secret was worth the
  ~15 minutes.
- **Agent extra scope:** first pass I said "add lightweight extras" without
  specifying what. Claude pushed back — correctly — that this was vague given
  the 1-day budget and asked me to pick exactly one, capped. I picked static
  app categorization (productive/neutral/distracting) over app-switch
  counting, because it directly feeds a more interesting dashboard chart for
  roughly the same implementation cost.
- **DB layer:** better-sqlite3 + hand-written SQL over Prisma. Claude's
  reasoning: Prisma's codegen/schema-first workflow costs real setup minutes
  on a tight budget, and hand-written schema arguably signals more direct
  engineering judgment than ORM boilerplate for a project this size. Agreed.
- **Dashboard refresh:** polling every 5–10s over WebSockets. Claude flagged
  WebSockets as "more impressive-looking" but disproportionate — a whole
  connection-management layer for a use case that doesn't need sub-second
  updates. Agreed, went with polling.
- **Agent UI:** menu-bar app (`NSStatusItem`) over a dock window. Claude
  pointed out this is exactly how comparable real tools (Rewind, Timing,
  RescueTime) do it — idiomatic pattern a reviewer would recognize. Agreed.
- **macOS Accessibility permission handling:** degrade gracefully (collect
  everything except window title if the user hasn't granted Accessibility
  permission yet) over blocking until granted. Claude's reasoning: a demo
  reviewer who doesn't grant the permission immediately would otherwise see
  nothing work at all — bad first impression, and the brief's fields are
  useful even without titles. Agreed — this became acceptance criterion #4.

**Where I stepped in:** the "lightweight extras" vagueness above — Claude
caught that I hadn't actually made a decision and forced me to.

## Draft spec review (`/spec` Phase 4)

Claude wrote a full spec to disk (architecture diagram, SQL schema, API table
with request/response shapes, 12 numbered acceptance criteria, a
layer-by-layer testing plan, rollback plan, per-component effort estimate,
file reference table, explicit Out of Scope list). I reviewed the whole thing
and confirmed it matched what I wanted, with one addition: don't forget this
file (AI_USAGE.md).

## Quality/redaction gates (`/spec` Phase 4.5)

- Codex quality gate: skipped — `codex` CLI isn't installed on this machine.
  Claude reported this rather than silently skipping it.
- Semantic content review: ran, clean (no named individuals in negative
  context, no confidential/NDA material).
- Redaction scan: flagged 3 MEDIUM findings — turned out to be false
  positives (the example JSON's epoch-millisecond timestamps coincidentally
  pattern-matched a Luhn-valid credit card number and E.164 phone format).
  Claude explained why they were false positives instead of blindly
  auto-redacting the example, and I confirmed to proceed as-is.

## Filing and archiving (`/spec` Phase 5)

No `gh` CLI installed, so no real GitHub issue was filed — Claude printed the
title/body for manual paste later and archived the spec locally instead.
Given there was no git repo and I was actively in the session, I chose to
build interactively with Claude rather than have it spawn a detached
background agent — that path would've captured a lot less of the real
decision-making this file is supposed to show.

## Repo setup

`git init` run in the project root. This file created next, before any
component code, per the brief's instruction to start capturing before
writing code.

---

## Component builds

Entries below are appended as each component (agent → backend → dashboard)
is actually built, in the order the brief requires.

### Desktop Agent (Swift, macOS)

_(to be filled in as the agent is built)_

### Backend API (Node.js + TypeScript)

_(to be filled in as the backend is built)_

### Dashboard (React + TypeScript)

_(to be filled in as the dashboard is built)_
