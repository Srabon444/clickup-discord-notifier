import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import type { NextRequest } from "next/server";
import { GET } from "./route";
import { createSessionToken } from "@/lib/session";

function requestWithCookie(token?: string) {
  return {
    cookies: {
      get: (name: string) => (name === "dashboard_session" && token !== undefined ? { value: token } : undefined),
    },
  } as unknown as NextRequest;
}

const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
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

describe("backup job status route", () => {
  test("rejects a request without a session", async () => {
    const res = await GET(requestWithCookie(), ctx("0123456789abcdef"));
    expect(res.status).toBe(401);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test.each(["../status", "a/b", "a.b", "x".repeat(65)])("rejects job id %s", async (id) => {
    const res = await GET(requestWithCookie(await createSessionToken("secret")), ctx(id));
    expect(res.status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test("forwards to /jobs/<id>, resolves relative links and drops non-http ones", async () => {
    fetchMock.mockResolvedValue(
      new Response(
        JSON.stringify({
          status: "done",
          files: [
            { file: "a.sql.gz", size: 10, url: "https://minio.example/a?sig=1" },
            { file: "b.sql.gz", size: 20, url: "/download/tok" },
            { file: "c.sql.gz", size: 30, url: "javascript:alert(1)" },
          ],
        }),
        { status: 200 },
      ),
    );
    const res = await GET(requestWithCookie(await createSessionToken("secret")), ctx("0123456789abcdef"));
    expect(fetchMock).toHaveBeenCalledWith("https://backup.example/jobs/0123456789abcdef", {
      method: "GET",
      headers: { Authorization: "Bearer backup-secret" },
      cache: "no-store",
    });
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect((await res.json()).files.map((f: { url?: string }) => f.url)).toEqual([
      "https://minio.example/a?sig=1",
      "https://backup.example/download/tok",
      undefined,
    ]);
  });

  test("relays a 404 from the backup service", async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ error: "not found" }), { status: 404 }));
    const res = await GET(requestWithCookie(await createSessionToken("secret")), ctx("deadbeefdeadbeef"));
    expect(res.status).toBe(404);
  });
});
