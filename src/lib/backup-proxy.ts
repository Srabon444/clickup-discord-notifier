import { NextResponse, type NextRequest } from "next/server";
import { verifySessionToken } from "@/lib/session";

export const BACKUP_TARGETS: readonly string[] = ["kimly-stg", "gl-stg", "gl-uat", "gl-prod", "lcc-stg", "lcc-prod"];
export const DOWNLOAD_ONLY_TARGETS: readonly string[] = ["lcc-stg", "lcc-prod"];
export const BACKUP_MODES: readonly string[] = ["discord", "download"];

export async function rejectWithoutSession(req: NextRequest): Promise<NextResponse | null> {
  const expectedPass = process.env.DASHBOARD_PASSWORD;
  const token = req.cookies.get("dashboard_session")?.value;
  if (!expectedPass || !token || !(await verifySessionToken(token, expectedPass))) {
    return NextResponse.json({ error: "Not logged in" }, { status: 401 });
  }
  return null;
}

export async function forwardToBackupService(
  path: string,
  method: "GET" | "POST",
  body?: string,
  mapData: (data: unknown, baseUrl: string) => unknown = (data) => data,
): Promise<NextResponse> {
  const baseUrl = process.env.BACKUP_TRIGGER_URL;
  const secret = process.env.BACKUP_TRIGGER_SECRET;
  if (!baseUrl || !secret) {
    return NextResponse.json({ error: "Backup trigger is not configured" }, { status: 500 });
  }

  const headers: Record<string, string> = { Authorization: `Bearer ${secret}` };
  if (body !== undefined) headers["Content-Type"] = "application/json";

  try {
    const r = await fetch(`${baseUrl}${path}`, {
      method,
      headers,
      ...(body !== undefined && { body }),
      cache: "no-store",
    });
    const data = await r.json().catch(() => ({}));
    return NextResponse.json(mapData(data, baseUrl), { status: r.status, headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return NextResponse.json(
      { error: `Backup service unreachable: ${error instanceof Error ? error.message : "unknown error"}` },
      { status: 502 },
    );
  }
}
