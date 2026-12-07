import { NextResponse, type NextRequest } from "next/server";
import {
  BACKUP_MODES,
  BACKUP_TARGETS,
  forwardToBackupService,
  rejectWithoutSession,
} from "@/lib/backup-proxy";

function badRequest(error: string) {
  return NextResponse.json({ error }, { status: 400 });
}

export async function POST(req: NextRequest) {
  const denied = await rejectWithoutSession(req);
  if (denied) return denied;

  const raw = await req.text().catch(() => "");
  if (!raw.trim()) return forwardToBackupService("/trigger", "POST");

  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return badRequest("Invalid JSON");
  }
  if (typeof body !== "object" || body === null || Array.isArray(body)) return badRequest("Body must be a JSON object");

  const { targets, mode } = body as { targets?: unknown; mode?: unknown };
  if (targets === undefined && mode === undefined) return forwardToBackupService("/trigger", "POST");
  if (targets === undefined || mode === undefined) return badRequest("Send both targets and mode, or neither");

  if (!Array.isArray(targets) || targets.length === 0 || !targets.every((t) => BACKUP_TARGETS.includes(t))) {
    return badRequest("Invalid target");
  }
  if (typeof mode !== "string" || !BACKUP_MODES.includes(mode)) return badRequest("Invalid mode");
  return forwardToBackupService("/trigger", "POST", JSON.stringify({ targets: [...new Set(targets as string[])], mode }));
}

export async function GET(req: NextRequest) {
  const denied = await rejectWithoutSession(req);
  if (denied) return denied;
  return forwardToBackupService("/status", "GET");
}
