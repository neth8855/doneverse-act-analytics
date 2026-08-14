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
    expect(activity.body[0].category).toBe("uncategorized");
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
