import { NextResponse, type NextRequest } from "next/server";
import { forwardToBackupService, rejectWithoutSession } from "@/lib/backup-proxy";

function toSafeDownloadUrl(url: unknown, baseUrl: string): string | undefined {
  if (typeof url !== "string") return undefined;
  try {
    const resolved = new URL(url, baseUrl);
    return resolved.protocol === "https:" || resolved.protocol === "http:" ? resolved.href : undefined;
  } catch {
    return undefined;
  }
}

function withSafeFileUrls(data: unknown, baseUrl: string): unknown {
  if (typeof data !== "object" || data === null || !Array.isArray((data as { files?: unknown }).files)) return data;
  const job = data as { files: unknown[] };
  return {
    ...job,
    files: job.files.map((f) =>
      typeof f === "object" && f !== null ? { ...f, url: toSafeDownloadUrl((f as { url?: unknown }).url, baseUrl) } : f,
    ),
  };
}

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const denied = await rejectWithoutSession(req);
  if (denied) return denied;

  const { id } = await params;
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(id)) return NextResponse.json({ error: "Bad job id" }, { status: 400 });

  return forwardToBackupService(`/jobs/${id}`, "GET", undefined, withSafeFileUrls);
}
