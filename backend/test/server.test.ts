import { describe, it, expect } from "vitest";
import request from "supertest";
import { openDb } from "../src/db.js";
import { createApp } from "../src/server.js";

process.env.DONEVERSE_API_KEY = "test-key";

function freshApp() {
  const db = openDb(":memory:");
  return createApp(db);
}

describe("POST /api/events", () => {
  it("rejects requests without a valid API key (acceptance criterion #6)", async () => {
    const app = freshApp();
    const res = await request(app).post("/api/events").send({ deviceId: "d1", events: [] });
    expect(res.status).toBe(401);
  });

  it("rejects requests with the wrong API key", async () => {
    const app = freshApp();
    const res = await request(app)
      .post("/api/events")
      .set("X-API-Key", "wrong-key")
      .send({ deviceId: "d1", events: [] });
    expect(res.status).toBe(401);
  });

  it("accepts a valid batch and makes the device visible via GET /api/devices", async () => {
    const app = freshApp();
    const now = Date.now();
    const res = await request(app)
      .post("/api/events")
      .set("X-API-Key", "test-key")
      .send({
        deviceId: "d1",
        deviceName: "Test Mac",
        events: [
          {
            appName: "VS Code",
            appBundleId: "com.microsoft.VSCode",
            windowTitle: "server.ts",
            category: "productive",
            isIdle: false,
            startedAt: now - 10_000,
            endedAt: now
          }
        ]
      });
    expect(res.status).toBe(201);
    expect(res.body.acceptedCount).toBe(1);
    expect(res.body.rejected).toEqual([]);

    const devices = await request(app).get("/api/devices");
    expect(devices.body).toHaveLength(1);
    expect(devices.body[0].id).toBe("d1");
    expect(devices.body[0].activeMs).toBeGreaterThan(0);
  });

  it("isolates a malformed event in a batch instead of dropping the whole batch (acceptance criterion #7)", async () => {
    const app = freshApp();
    const now = Date.now();
    const res = await request(app)
      .post("/api/events")
      .set("X-API-Key", "test-key")
      .send({
        deviceId: "d1",
        events: [
          { appName: "Valid App", appBundleId: "com.valid.app", isIdle: false, startedAt: now - 5000, endedAt: now },
          { appName: "", appBundleId: "com.bad.app", isIdle: false, startedAt: now - 5000, endedAt: now }, // empty appName
          { appName: "Backwards", appBundleId: "com.bad2.app", isIdle: false, startedAt: now, endedAt: now - 5000 } // endedAt before startedAt
        ]
      });
    expect(res.status).toBe(207);
    expect(res.body.acceptedCount).toBe(1);
    expect(res.body.rejected).toHaveLength(2);
    expect(res.body.rejected[0].index).toBe(1);
    expect(res.body.rejected[1].index).toBe(2);
  });

  it("defaults an unknown/missing category to 'uncategorized' rather than rejecting", async () => {
    const app = freshApp();
    const now = Date.now();
    const res = await request(app)
      .post("/api/events")
      .set("X-API-Key", "test-key")
      .send({
        deviceId: "d1",
        events: [{ appName: "X", appBundleId: "com.x", isIdle: false, startedAt: now - 1000, endedAt: now }]
      });
    expect(res.status).toBe(201);

    const activity = await request(app).get("/api/activity");
    expect(activity.body.rows[0].category).toBe("uncategorized");
  });

  // Backend payload compatibility for the domain-first categorization change
  // (requirement: "backend payload compatibility if schema/API changes").
  it("accepts and round-trips a domain field sent by browser-tab-aware agent events", async () => {
    const app = freshApp();
    const now = Date.now();
    const res = await request(app)
      .post("/api/events")
      .set("X-API-Key", "test-key")
      .send({
        deviceId: "d1",
        events: [
          {
            appName: "Google Chrome",
            appBundleId: "com.google.Chrome",
            windowTitle: "Example - YouTube",
            domain: "youtube.com",
            category: "distracting",
            isIdle: false,
            startedAt: now - 10_000,
            endedAt: now
          }
        ]
      });
    expect(res.status).toBe(201);

    const activity = await request(app).get("/api/activity");
    expect(activity.body.rows[0].domain).toBe("youtube.com");
  });

  it("defaults a missing domain to null rather than rejecting (older agent builds won't send it)", async () => {
    const app = freshApp();
    const now = Date.now();
    const res = await request(app)
      .post("/api/events")
      .set("X-API-Key", "test-key")
      .send({
        deviceId: "d1",
        events: [{ appName: "VS Code", appBundleId: "com.microsoft.VSCode", isIdle: false, startedAt: now - 1000, endedAt: now }]
      });
    expect(res.status).toBe(201);

    const activity = await request(app).get("/api/activity");
    expect(activity.body.rows[0].domain).toBeNull();
  });

  it("rejects a non-string domain but isolates it from the rest of the batch", async () => {
    const app = freshApp();
    const now = Date.now();
    const res = await request(app)
      .post("/api/events")
      .set("X-API-Key", "test-key")
      .send({
        deviceId: "d1",
        events: [
          { appName: "Valid App", appBundleId: "com.valid.app", isIdle: false, startedAt: now - 5000, endedAt: now },
          { appName: "Bad Domain", appBundleId: "com.google.Chrome", domain: 12345, isIdle: false, startedAt: now - 5000, endedAt: now }
        ]
      });
    expect(res.status).toBe(207);
    expect(res.body.acceptedCount).toBe(1);
    expect(res.body.rejected).toHaveLength(1);
    expect(res.body.rejected[0].index).toBe(1);
  });
});

describe("GET /api/activity", () => {
  async function seedMixedActivity(app: ReturnType<typeof freshApp>) {
    const now = Date.now();
    await request(app)
      .post("/api/events")
      .set("X-API-Key", "test-key")
      .send({
        deviceId: "d1",
        deviceName: "Device One",
        events: [
          { appName: "VS Code", appBundleId: "com.vscode", category: "productive", isIdle: false, startedAt: now - 50_000, endedAt: now - 40_000 },
          { appName: "Netflix", appBundleId: "com.netflix", category: "distracting", isIdle: false, startedAt: now - 40_000, endedAt: now - 20_000 },
          { appName: "Away", appBundleId: "idle", category: "uncategorized", isIdle: true, startedAt: now - 20_000, endedAt: now - 10_000 }
        ]
      });
    await request(app)
      .post("/api/events")
      .set("X-API-Key", "test-key")
      .send({
        deviceId: "d2",
        deviceName: "Device Two",
        events: [{ appName: "Slack", appBundleId: "com.slack", category: "neutral", isIdle: false, startedAt: now - 10_000, endedAt: now }]
      });
    return now;
  }

  it("returns rows, total, and totals — not a bare array", async () => {
    const app = freshApp();
    await seedMixedActivity(app);
    const res = await request(app).get("/api/activity");
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body.rows)).toBe(true);
    expect(res.body.total).toBe(4);
    expect(res.body.totals).toHaveProperty("activeMs");
    expect(res.body.totals).toHaveProperty("idleMs");
  });

  it("filters by deviceId, category, and isIdle independently", async () => {
    const app = freshApp();
    await seedMixedActivity(app);

    const byDevice = await request(app).get("/api/activity?deviceId=d2");
    expect(byDevice.body.total).toBe(1);
    expect(byDevice.body.rows[0].app_name).toBe("Slack");

    const byCategory = await request(app).get("/api/activity?category=distracting");
    expect(byCategory.body.total).toBe(1);
    expect(byCategory.body.rows[0].app_name).toBe("Netflix");

    const byIdle = await request(app).get("/api/activity?isIdle=true");
    expect(byIdle.body.total).toBe(1);
    expect(byIdle.body.rows[0].app_name).toBe("Away");

    const combined = await request(app).get("/api/activity?deviceId=d1&category=productive");
    expect(combined.body.total).toBe(1);
    expect(combined.body.rows[0].app_name).toBe("VS Code");
  });

  it("sorts by duration_ms ascending when asked, defaults to started_at descending otherwise", async () => {
    const app = freshApp();
    await seedMixedActivity(app);

    const defaultOrder = await request(app).get("/api/activity");
    const defaultTimes = defaultOrder.body.rows.map((r: { started_at: number }) => r.started_at);
    expect([...defaultTimes].sort((a, b) => b - a)).toEqual(defaultTimes);

    const byDuration = await request(app).get("/api/activity?sort=duration_ms&dir=asc");
    const durations = byDuration.body.rows.map((r: { duration_ms: number }) => r.duration_ms);
    expect([...durations].sort((a, b) => a - b)).toEqual(durations);
  });

  it("rejects an unknown sort column by falling back to started_at rather than erroring", async () => {
    const app = freshApp();
    await seedMixedActivity(app);
    const res = await request(app).get("/api/activity?sort=not_a_real_column; DROP TABLE devices;--");
    expect(res.status).toBe(200);
    expect(res.body.total).toBe(4);
  });

  it("paginates with limit/offset while total reflects the full filtered count", async () => {
    const app = freshApp();
    await seedMixedActivity(app);

    const page1 = await request(app).get("/api/activity?limit=2&offset=0");
    expect(page1.body.rows).toHaveLength(2);
    expect(page1.body.total).toBe(4);

    const page2 = await request(app).get("/api/activity?limit=2&offset=2");
    expect(page2.body.rows).toHaveLength(2);
    expect(page2.body.total).toBe(4);

    const page1Ids = page1.body.rows.map((r: { id: number }) => r.id);
    const page2Ids = page2.body.rows.map((r: { id: number }) => r.id);
    expect(page1Ids.some((id: number) => page2Ids.includes(id))).toBe(false);
  });
});

describe("GET /api/devices/:id/summary", () => {
  it("404s for an unknown device", async () => {
    const app = freshApp();
    const res = await request(app).get("/api/devices/does-not-exist/summary");
    expect(res.status).toBe(404);
  });

  it("returns active/idle totals and top apps for a known device", async () => {
    const app = freshApp();
    const now = Date.now();
    await request(app)
      .post("/api/events")
      .set("X-API-Key", "test-key")
      .send({
        deviceId: "d1",
        events: [
          { appName: "VS Code", appBundleId: "com.vscode", category: "productive", isIdle: false, startedAt: now - 60_000, endedAt: now - 30_000 },
          { appName: "Away", appBundleId: "away", isIdle: true, startedAt: now - 30_000, endedAt: now }
        ]
      });

    const res = await request(app).get("/api/devices/d1/summary?range=today");
    expect(res.status).toBe(200);
    expect(res.body.totals.activeMs).toBe(30_000);
    expect(res.body.totals.idleMs).toBe(30_000);
    expect(res.body.topApps[0].appName).toBe("VS Code");
  });
});

describe("GET /api/overview", () => {
  it("reports device counts and org-wide totals", async () => {
    const app = freshApp();
    const res = await request(app).get("/api/overview");
    expect(res.status).toBe(200);
    expect(res.body).toHaveProperty("totalDevices");
    expect(res.body).toHaveProperty("onlineDevices");
    expect(res.body).toHaveProperty("totals");
    expect(res.body).toHaveProperty("topApps");
    expect(res.body).toHaveProperty("byCategory");
  });

  it("aggregates org-wide category totals across multiple devices", async () => {
    const app = freshApp();
    const now = Date.now();
    await request(app)
      .post("/api/events")
      .set("X-API-Key", "test-key")
      .send({
        deviceId: "d1",
        events: [{ appName: "VS Code", appBundleId: "com.vscode", category: "productive", isIdle: false, startedAt: now - 10_000, endedAt: now }]
      });
    await request(app)
      .post("/api/events")
      .set("X-API-Key", "test-key")
      .send({
        deviceId: "d2",
        events: [{ appName: "Netflix", appBundleId: "com.netflix", category: "distracting", isIdle: false, startedAt: now - 20_000, endedAt: now - 10_000 }]
      });

    const res = await request(app).get("/api/overview");
    const categories = res.body.byCategory.map((c: { category: string }) => c.category);
    expect(categories).toContain("productive");
    expect(categories).toContain("distracting");
  });
});
