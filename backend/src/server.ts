import express, { type Express, type Request, type Response, type NextFunction } from "express";
import cors from "cors";
import type Database from "better-sqlite3";
import { openDb } from "./db.js";

const ONLINE_THRESHOLD_MS = 5 * 60 * 1000; // "active device" = seen in the last 5 minutes

// Read lazily (not as a module-level constant) so it reflects the current
// env at request time — matters for tests, which set DONEVERSE_API_KEY
// after this module has already been imported.
function currentApiKey(): string {
  return process.env.DONEVERSE_API_KEY ?? "dev-local-key";
}

interface IncomingEvent {
  appName?: unknown;
  appBundleId?: unknown;
  windowTitle?: unknown;
  domain?: unknown;
  category?: unknown;
  isIdle?: unknown;
  startedAt?: unknown;
  endedAt?: unknown;
}

const VALID_CATEGORIES = new Set(["productive", "neutral", "distracting", "uncategorized"]);

interface ValidatedEvent {
  appName: string;
  appBundleId: string;
  windowTitle: string | null;
  domain: string | null;
  category: string;
  isIdle: boolean;
  startedAt: number;
  endedAt: number;
}

function validateEvent(e: IncomingEvent, index: number): { ok: true; value: ValidatedEvent } | { ok: false; index: number; reason: string } {
  if (typeof e.appName !== "string" || e.appName.length === 0) {
    return { ok: false, index, reason: "appName must be a non-empty string" };
  }
  if (typeof e.appBundleId !== "string" || e.appBundleId.length === 0) {
    return { ok: false, index, reason: "appBundleId must be a non-empty string" };
  }
  if (e.windowTitle !== undefined && e.windowTitle !== null && typeof e.windowTitle !== "string") {
    return { ok: false, index, reason: "windowTitle must be a string or null" };
  }
  // Expected to already be a bare domain (no scheme/path/query/fragment) by
  // the time it gets here — the agent normalizes it before sending (see
  // NativeMessagingHost.normalizeToDomain) — but this only validates type,
  // not shape, since a malformed domain string is harmless to store as-is
  // and rejecting the whole event over it would lose real activity data for
  // no benefit.
  if (e.domain !== undefined && e.domain !== null && typeof e.domain !== "string") {
    return { ok: false, index, reason: "domain must be a string or null" };
  }
  const category = typeof e.category === "string" && VALID_CATEGORIES.has(e.category) ? e.category : "uncategorized";
  if (typeof e.isIdle !== "boolean") {
    return { ok: false, index, reason: "isIdle must be a boolean" };
  }
  if (typeof e.startedAt !== "number" || typeof e.endedAt !== "number") {
    return { ok: false, index, reason: "startedAt/endedAt must be epoch-millisecond numbers" };
  }
  if (e.endedAt <= e.startedAt) {
    return { ok: false, index, reason: "endedAt must be after startedAt" };
  }
  return {
    ok: true,
    value: {
      appName: e.appName,
      appBundleId: e.appBundleId,
      windowTitle: (e.windowTitle as string | null | undefined) ?? null,
      domain: (e.domain as string | null | undefined) ?? null,
      category,
      isIdle: e.isIdle,
      startedAt: e.startedAt,
      endedAt: e.endedAt
    }
  };
}

export function createApp(db: Database.Database): Express {
  const app = express();
  app.use(cors());
  app.use(express.json({ limit: "2mb" }));

  const requireApiKey = (req: Request, res: Response, next: NextFunction) => {
    if (req.header("X-API-Key") !== currentApiKey()) {
      res.status(401).json({ error: "missing or invalid X-API-Key" });
      return;
    }
    next();
  };

  // --- POST /api/events -----------------------------------------------
  app.post("/api/events", requireApiKey, (req: Request, res: Response) => {
    const { deviceId, deviceName, events } = req.body ?? {};
    if (typeof deviceId !== "string" || deviceId.length === 0) {
      res.status(400).json({ error: "deviceId is required" });
      return;
    }
    if (!Array.isArray(events)) {
      res.status(400).json({ error: "events must be an array" });
      return;
    }

    const now = Date.now();
    const upsertDevice = db.prepare(`
      INSERT INTO devices (id, name, first_seen, last_seen)
      VALUES (?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET name = excluded.name, last_seen = excluded.last_seen
    `);
    const insertEvent = db.prepare(`
      INSERT INTO activity_events
        (device_id, app_name, app_bundle_id, window_title, domain, category, is_idle, started_at, ended_at, duration_ms)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const accepted: number[] = [];
    const rejected: { index: number; reason: string }[] = [];

    const persistBatch = db.transaction(() => {
      upsertDevice.run(deviceId, typeof deviceName === "string" ? deviceName : deviceId, now, now);
      events.forEach((raw: IncomingEvent, index: number) => {
        const result = validateEvent(raw, index);
        if (!result.ok) {
          rejected.push({ index: result.index, reason: result.reason });
          return;
        }
        const { value } = result;
        insertEvent.run(
          deviceId,
          value.appName,
          value.appBundleId,
          value.windowTitle,
          value.domain,
          value.category,
          value.isIdle ? 1 : 0,
          value.startedAt,
          value.endedAt,
          value.endedAt - value.startedAt
        );
        accepted.push(index);
      });
    });
    persistBatch();

    res.status(rejected.length > 0 ? 207 : 201).json({
      acceptedCount: accepted.length,
      rejected
    });
  });

  // --- GET /api/devices -------------------------------------------------
  app.get("/api/devices", (_req: Request, res: Response) => {
    const startOfToday = startOfTodayMs();
    const rows = db.prepare(`
      SELECT
        d.id, d.name, d.last_seen as lastSeen,
        COALESCE(SUM(CASE WHEN e.is_idle = 0 THEN e.duration_ms ELSE 0 END), 0) as activeMs,
        COALESCE(SUM(CASE WHEN e.is_idle = 1 THEN e.duration_ms ELSE 0 END), 0) as idleMs
      FROM devices d
      LEFT JOIN activity_events e ON e.device_id = d.id AND e.started_at >= ?
      GROUP BY d.id
      ORDER BY d.last_seen DESC
    `).all(startOfToday) as { id: string; name: string; lastSeen: number; activeMs: number; idleMs: number }[];

    const now = Date.now();
    res.json(rows.map(r => ({ ...r, online: now - r.lastSeen <= ONLINE_THRESHOLD_MS })));
  });

  // --- GET /api/devices/:id/summary -------------------------------------
  app.get("/api/devices/:id/summary", (req: Request, res: Response) => {
    const since = rangeSinceMs(req.query.range);
    const deviceId = req.params.id;

    const device = db.prepare(`SELECT id, name, last_seen as lastSeen FROM devices WHERE id = ?`).get(deviceId);
    if (!device) {
      res.status(404).json({ error: "device not found" });
      return;
    }

    const totals = db.prepare(`
      SELECT
        COALESCE(SUM(CASE WHEN is_idle = 0 THEN duration_ms ELSE 0 END), 0) as activeMs,
        COALESCE(SUM(CASE WHEN is_idle = 1 THEN duration_ms ELSE 0 END), 0) as idleMs
      FROM activity_events WHERE device_id = ? AND started_at >= ?
    `).get(deviceId, since);

    const topApps = db.prepare(`
      SELECT app_name as appName, SUM(duration_ms) as totalMs
      FROM activity_events
      WHERE device_id = ? AND started_at >= ? AND is_idle = 0
      GROUP BY app_bundle_id
      ORDER BY totalMs DESC
      LIMIT 10
    `).all(deviceId, since);

    const byCategory = db.prepare(`
      SELECT category, SUM(duration_ms) as totalMs
      FROM activity_events
      WHERE device_id = ? AND started_at >= ? AND is_idle = 0
      GROUP BY category
      ORDER BY totalMs DESC
    `).all(deviceId, since);

    res.json({ device, totals, topApps, byCategory });
  });

  // --- GET /api/activity -------------------------------------------------
  // Supports filtering (deviceId, category, isIdle, range), sorting (a
  // whitelisted column + direction), and offset/limit pagination. Returns
  // { rows, total, totals } rather than a bare array so the dashboard's
  // Recent Activity panel can show "N of M" counts and active/idle totals
  // for whatever the current filter matches, not just the current page.
  const ACTIVITY_SORT_COLUMNS: Record<string, string> = {
    started_at: "e.started_at",
    duration_ms: "e.duration_ms",
    app_name: "e.app_name",
    device_name: "d.name"
  };

  app.get("/api/activity", (req: Request, res: Response) => {
    const since = rangeSinceMs(req.query.range);
    const limit = Math.min(Math.max(Number(req.query.limit) || 50, 1), 200);
    const offset = Math.max(Number(req.query.offset) || 0, 0);
    const deviceId = typeof req.query.deviceId === "string" && req.query.deviceId.length > 0 ? req.query.deviceId : null;
    const category = typeof req.query.category === "string" && VALID_CATEGORIES.has(req.query.category) ? req.query.category : null;
    const isIdle = req.query.isIdle === "true" ? 1 : req.query.isIdle === "false" ? 0 : null;

    const sortKey = typeof req.query.sort === "string" && ACTIVITY_SORT_COLUMNS[req.query.sort] ? req.query.sort : "started_at";
    const sortColumn = ACTIVITY_SORT_COLUMNS[sortKey];
    const dir = req.query.dir === "asc" ? "ASC" : "DESC";

    const conditions: string[] = ["e.started_at >= ?"];
    const params: (string | number)[] = [since];
    if (deviceId) {
      conditions.push("e.device_id = ?");
      params.push(deviceId);
    }
    if (category) {
      conditions.push("e.category = ?");
      params.push(category);
    }
    if (isIdle !== null) {
      conditions.push("e.is_idle = ?");
      params.push(isIdle);
    }
    const whereClause = conditions.join(" AND ");

    // sortColumn/dir come only from the fixed whitelists above (never
    // interpolated from raw user input), so this is safe despite not being
    // a bound parameter — ORDER BY column/direction can't be parameterized.
    const rows = db.prepare(`
      SELECT e.*, d.name as deviceName FROM activity_events e
      JOIN devices d ON d.id = e.device_id
      WHERE ${whereClause}
      ORDER BY ${sortColumn} ${dir}
      LIMIT ? OFFSET ?
    `).all(...params, limit, offset);

    const { total } = db.prepare(`
      SELECT COUNT(*) as total FROM activity_events e
      JOIN devices d ON d.id = e.device_id
      WHERE ${whereClause}
    `).get(...params) as { total: number };

    const totals = db.prepare(`
      SELECT
        COALESCE(SUM(CASE WHEN e.is_idle = 0 THEN e.duration_ms ELSE 0 END), 0) as activeMs,
        COALESCE(SUM(CASE WHEN e.is_idle = 1 THEN e.duration_ms ELSE 0 END), 0) as idleMs
      FROM activity_events e
      JOIN devices d ON d.id = e.device_id
      WHERE ${whereClause}
    `).get(...params);

    res.json({ rows, total, totals });
  });

  // --- GET /api/overview --------------------------------------------------
  app.get("/api/overview", (req: Request, res: Response) => {
    const since = rangeSinceMs(req.query.range);
    const now = Date.now();

    const deviceCounts = db.prepare(`
      SELECT
        COUNT(*) as totalDevices,
        SUM(CASE WHEN last_seen >= ? THEN 1 ELSE 0 END) as onlineDevices
      FROM devices
    `).get(now - ONLINE_THRESHOLD_MS) as { totalDevices: number; onlineDevices: number };

    const totals = db.prepare(`
      SELECT
        COALESCE(SUM(CASE WHEN is_idle = 0 THEN duration_ms ELSE 0 END), 0) as activeMs,
        COALESCE(SUM(CASE WHEN is_idle = 1 THEN duration_ms ELSE 0 END), 0) as idleMs
      FROM activity_events WHERE started_at >= ?
    `).get(since);

    const topApps = db.prepare(`
      SELECT app_name as appName, SUM(duration_ms) as totalMs
      FROM activity_events
      WHERE started_at >= ? AND is_idle = 0
      GROUP BY app_bundle_id
      ORDER BY totalMs DESC
      LIMIT 10
    `).all(since);

    const byCategory = db.prepare(`
      SELECT category, SUM(duration_ms) as totalMs
      FROM activity_events
      WHERE started_at >= ? AND is_idle = 0
      GROUP BY category
      ORDER BY totalMs DESC
    `).all(since);

    res.json({ ...deviceCounts, totals, topApps, byCategory });
  });

  return app;
}

function startOfTodayMs(): number {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

function rangeSinceMs(range: unknown): number {
  if (range === "7d") return Date.now() - 7 * 24 * 60 * 60 * 1000;
  return startOfTodayMs(); // default: "today"
}

// Only boot an HTTP server when run directly (`npm run dev`/`start`), not
// when imported by tests via createApp(db).
if (import.meta.url === `file://${process.argv[1]}`) {
  const db = openDb();
  const app = createApp(db);
  const port = process.env.PORT ? Number(process.env.PORT) : 3001;
  app.listen(port, () => {
    console.log(`Doneverse backend listening on http://localhost:${port}`);
  });
}
