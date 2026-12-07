import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import type { NextRequest } from "next/server";
import { GET, POST } from "./route";
import { createSessionToken } from "@/lib/session";

function requestWithCookie(token?: string, body = "") {
  return {
    cookies: {
      get: (name: string) => (name === "dashboard_session" && token !== undefined ? { value: token } : undefined),
    },
    text: async () => body,
  } as unknown as NextRequest;
}

async function loggedIn(body?: string) {
  return requestWithCookie(await createSessionToken("secret"), body);
}

const fetchMock = vi.fn();

beforeEach(() => {
  process.env.DASHBOARD_PASSWORD = "secret";
  process.env.BACKUP_TRIGGER_URL = "https://backup.example";
  process.env.BACKUP_TRIGGER_SECRET = "backup-secret";
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("backup-trigger route", () => {
  test("rejects a request without a session and never calls the backup service", async () => {
    const res = await POST(requestWithCookie());
    expect(res.status).toBe(401);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test("rejects a forged session cookie", async () => {
    const res = await POST(requestWithCookie(await createSessionToken("wrong-secret")));
    expect(res.status).toBe(401);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test("forwards POST to /trigger with the bearer secret and relays status + body", async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ retryAfterSec: 120 }), { status: 429 }));
    const res = await POST(requestWithCookie(await createSessionToken("secret")));
    expect(fetchMock).toHaveBeenCalledWith("https://backup.example/trigger", {
      method: "POST",
      headers: { Authorization: "Bearer backup-secret" },
      cache: "no-store",
    });
    expect(res.status).toBe(429);
    expect(await res.json()).toEqual({ retryAfterSec: 120 });
  });

  test("forwards GET to /status", async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ state: "idle" }), { status: 200 }));
    const res = await GET(requestWithCookie(await createSessionToken("secret")));
    expect(fetchMock.mock.calls[0][0]).toBe("https://backup.example/status");
    expect(res.status).toBe(200);
  });

  test("returns 500 when the backup env vars are missing", async () => {
    delete process.env.BACKUP_TRIGGER_SECRET;
    const res = await POST(requestWithCookie(await createSessionToken("secret")));
    expect(res.status).toBe(500);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test("returns 502 when the backup service is unreachable", async () => {
    fetchMock.mockRejectedValue(new Error("ECONNREFUSED"));
    const res = await POST(requestWithCookie(await createSessionToken("secret")));
    expect(res.status).toBe(502);
  });

  test("an empty JSON object keeps the old call with no body", async () => {
    fetchMock.mockResolvedValue(new Response("{}", { status: 202 }));
    await POST(await loggedIn("{}"));
    expect(fetchMock).toHaveBeenCalledWith("https://backup.example/trigger", {
      method: "POST",
      headers: { Authorization: "Bearer backup-secret" },
      cache: "no-store",
    });
  });

  test("forwards targets and mode as JSON", async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ jobId: "abc123" }), { status: 202 }));
    const res = await POST(await loggedIn(JSON.stringify({ targets: ["gl-uat", "gl-uat"], mode: "download" })));
    expect(fetchMock).toHaveBeenCalledWith("https://backup.example/trigger", {
      method: "POST",
      headers: { Authorization: "Bearer backup-secret", "Content-Type": "application/json" },
      body: JSON.stringify({ targets: ["gl-uat"], mode: "download" }),
      cache: "no-store",
    });
    expect(res.status).toBe(202);
    expect(await res.json()).toEqual({ jobId: "abc123" });
  });

  test.each([
    ["lcc-stg", "discord"],
    ["lcc-prod", "discord"],
    ["lcc-stg", "download"],
    ["lcc-prod", "download"],
  ])("forwards %s in %s mode", async (target, mode) => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ jobId: "abc123" }), { status: 202 }));
    const res = await POST(await loggedIn(JSON.stringify({ targets: [target], mode })));
    expect(fetchMock.mock.calls[0][1].body).toBe(JSON.stringify({ targets: [target], mode }));
    expect(res.status).toBe(202);
  });

  test.each([
    ["unknown target", { targets: ["gl-dev"], mode: "download" }],
    ["empty targets", { targets: [], mode: "download" }],
    ["targets not an array", { targets: "gl-uat", mode: "download" }],
    ["unknown mode", { targets: ["gl-uat"], mode: "email" }],
    ["mode without targets", { mode: "download" }],
    ["targets without mode", { targets: ["gl-uat"] }],
  ])("rejects %s with 400 and never calls the backup service", async (_name, body) => {
    const res = await POST(await loggedIn(JSON.stringify(body)));
    expect(res.status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test.each(["not json", "null", "[]", "\"gl-uat\""])("rejects body %s with 400", async (body) => {
    const res = await POST(await loggedIn(body));
    expect(res.status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test("checks the session before validating the body", async () => {
    const res = await POST(requestWithCookie(undefined, JSON.stringify({ targets: ["gl-dev"], mode: "discord" })));
    expect(res.status).toBe(401);
  });
});
