"use client";

import { Fragment, useState, type CSSProperties } from "react";

type Mode = "discord" | "download";
type Row = { id: string; label: string; productionName?: string; downloadOnly?: boolean };
type RowState = { busy: boolean; ok?: boolean; msg?: string };
type JobFile = { file?: string; size?: number; url?: string };
type ApiBody = { error?: string; retryAfterSec?: number; jobId?: unknown; status?: string; files?: unknown; log?: unknown };

const ROWS: Row[] = [
  { id: "kimly-stg", label: "Kimly Staging" },
  { id: "gl-stg", label: "GL Staging" },
  { id: "gl-uat", label: "GL UAT" },
  { id: "gl-prod", label: "GL Prod", productionName: "GL PRODUCTION" },
  { id: "lcc-stg", label: "LCC Staging", downloadOnly: true },
  { id: "lcc-prod", label: "LCC Prod", productionName: "LCC PRODUCTION", downloadOnly: true },
];

const POLL_MS = 5000;
const MAX_WAIT_MS = 15 * 60_000;
const GREEN = "#51cf66";
const RED = "#ff6b6b";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const megabytes = (bytes?: number) => `${((Number(bytes) || 0) / 1048576).toFixed(1)} MB`;

function errorMessage(status: number, data: ApiBody, label: string) {
  if (status === 401) {
    return data.error === "Not logged in" ? "Session expired, log in again" : "Not authorized (check the backup trigger secret on Vercel)";
  }
  if (status === 409) return `Already running for ${label}`;
  if (status === 429) return `Wait ${Math.ceil((Number(data.retryAfterSec) || 60) / 60)} min before backing up ${label} again`;
  if (status === 400) return "Invalid request";
  if (status === 404) return "Backup job not found";
  if (status < 500) return `Request failed (${status})`;
  return "Backup server unreachable";
}

async function waitForJob(jobId: string, deadline = Date.now() + MAX_WAIT_MS): Promise<{ status: number; job: ApiBody } | null> {
  if (Date.now() >= deadline) return null;
  await sleep(POLL_MS);
  const res = await fetch(`/api/backup-trigger/jobs/${encodeURIComponent(jobId)}`, { cache: "no-store" }).catch(() => null);
  if (!res || res.status >= 500) return waitForJob(jobId, deadline);
  const job: ApiBody = await res.json().catch(() => ({}));
  if (!res.ok) return { status: res.status, job };
  if (job.status === "done" || job.status === "partial" || job.status === "failed") return { status: 200, job };
  return waitForJob(jobId, deadline);
}

const IFRAME_LIFETIME_MS = 5 * 60_000;

function startDownload(url: string) {
  const frame = document.createElement("iframe");
  frame.style.display = "none";
  frame.src = url;
  document.body.appendChild(frame);
  setTimeout(() => frame.remove(), IFRAME_LIFETIME_MS);
}

const buttonBase: CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  gap: "0.4rem",
  padding: "0.5rem 1rem",
  color: "white",
  border: "none",
  whiteSpace: "nowrap",
};

function buttonStyle(kind: "discord" | "download", disabled: boolean): CSSProperties {
  return {
    ...buttonBase,
    ...(kind === "discord"
      ? { backgroundColor: disabled ? "#a71d2a" : "#dc3545" }
      : { backgroundColor: "transparent", border: "1px solid #8b949e" }),
    cursor: disabled ? "not-allowed" : "pointer",
    opacity: disabled ? 0.6 : 1,
  };
}

const DatabaseIcon = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <ellipse cx="12" cy="5" rx="8" ry="3" />
    <path d="M4 5v6c0 1.7 3.6 3 8 3s8-1.3 8-3V5" />
    <path d="M4 11v6c0 1.7 3.6 3 8 3s8-1.3 8-3v-6" />
  </svg>
);

const BellIcon = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9" />
    <path d="M13.7 21a2 2 0 0 1-3.4 0" />
  </svg>
);

const DownloadIcon = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
    <path d="M7 10l5 5 5-5" />
    <path d="M12 15V3" />
  </svg>
);

const Spinner = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" aria-hidden="true">
    <path d="M12 3a9 9 0 1 0 9 9">
      <animateTransform attributeName="transform" type="rotate" from="0 12 12" to="360 12 12" dur="0.8s" repeatCount="indefinite" />
    </path>
  </svg>
);

function StatusLine({ state }: { state?: RowState }) {
  if (!state?.msg) return <span />;
  return (
    <span
      role="status"
      style={{ display: "inline-flex", alignItems: "center", gap: "0.4rem", color: state.ok === false ? RED : state.ok ? GREEN : "white" }}
    >
      {state.busy && <Spinner />}
      {state.msg}
    </span>
  );
}

export function BackupPanel() {
  const [rows, setRows] = useState<Record<string, RowState>>({});
  const [notifyBusy, setNotifyBusy] = useState(false);
  const [notifyResult, setNotifyResult] = useState<{ ok: boolean; message: string } | null>(null);

  const update = (id: string, state: RowState) => setRows((prev) => ({ ...prev, [id]: state }));

  const run = async (row: Row, mode: Mode) => {
    if (row.downloadOnly && mode === "discord") return;
    if (
      row.productionName &&
      !window.confirm(
        `Take a NEW backup of ${row.productionName} and ${mode === "discord" ? "send the link to Discord" : "download it"}?`,
      )
    ) {
      return;
    }

    update(row.id, { busy: true, msg: "Backing up…" });
    try {
      const res = await fetch("/api/backup-trigger", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ targets: [row.id], mode }),
      });
      const started: ApiBody = await res.json().catch(() => ({}));
      if (res.status !== 202) {
        update(row.id, { busy: false, ok: false, msg: errorMessage(res.status, started, row.label) });
        return;
      }
      if (typeof started.jobId !== "string") {
        update(row.id, { busy: false, ok: false, msg: "Started, but the server returned no job id" });
        return;
      }
      if (mode === "discord") update(row.id, { busy: true, msg: "Started, link will appear in Discord in ~1–2 min" });

      const result = await waitForJob(started.jobId);
      if (!result) {
        update(row.id, { busy: false, ok: false, msg: "Timed out" });
        return;
      }
      const { status, job } = result;
      if (status !== 200) {
        update(row.id, { busy: false, ok: false, msg: errorMessage(status, job, row.label) });
        return;
      }
      if (job.status === "failed") {
        console.error("[backup]", job.log);
        update(row.id, { busy: false, ok: false, msg: "Failed. See server log" });
        return;
      }

      const partial = job.status === "partial" ? " (partial)" : "";
      if (mode === "discord") {
        update(row.id, { busy: false, ok: true, msg: `Sent to Discord ✓${partial}` });
        return;
      }
      const files = (Array.isArray(job.files) ? job.files : []) as JobFile[];
      const ready = files.filter((f): f is JobFile & { url: string } => typeof f?.url === "string");
      if (ready.length === 0) {
        update(row.id, { busy: false, ok: false, msg: "Backup finished but no download link came back" });
        return;
      }
      ready.forEach((f) => startDownload(f.url));
      const names = ready.map((f) => `${f.file ?? "file"} (${megabytes(f.size)})`).join(", ");
      update(row.id, { busy: false, ok: true, msg: `Downloaded ${names}${partial}` });
    } catch {
      update(row.id, { busy: false, ok: false, msg: "Backup server unreachable" });
    }
  };

  const backupAndNotify = async () => {
    setNotifyBusy(true);
    setNotifyResult(null);
    try {
      const res = await fetch("/api/backup-trigger", { method: "POST" });
      const data = await res.json().catch(() => ({}));
      if (res.status === 202) {
        setNotifyResult({ ok: true, message: "Backup started. The Discord link arrives in 1-2 minutes." });
      } else if (res.status === 409) {
        setNotifyResult({ ok: false, message: "A backup is already running." });
      } else if (res.status === 429) {
        const minutes = Math.ceil((Number(data.retryAfterSec) || 60) / 60);
        setNotifyResult({ ok: false, message: `Cooldown active. Try again in ${minutes} min.` });
      } else {
        setNotifyResult({ ok: false, message: `Failed: ${data.error ?? res.status}` });
      }
    } catch (error) {
      setNotifyResult({ ok: false, message: `Failed: ${error instanceof Error ? error.message : "Unknown error"}` });
    } finally {
      setNotifyBusy(false);
    }
  };

  return (
    <section aria-label="DB Backups" style={{ margin: "1rem 0", color: "white" }}>
      <h3>
        DB Backups <small style={{ opacity: 0.6, fontWeight: "normal" }}>(every click takes a fresh backup)</small>
      </h3>
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "max-content max-content max-content max-content minmax(10rem, 1fr)",
          alignItems: "center",
          gap: "0.5rem 0.75rem",
          marginTop: "0.75rem",
        }}
      >
        {ROWS.map((row) => {
          const state = rows[row.id];
          const busy = state?.busy ?? false;
          return (
            <Fragment key={row.id}>
              <span>{row.label}</span>
              {row.downloadOnly ? (
                <span aria-hidden="true" />
              ) : (
                <button
                  onClick={() => run(row, "discord")}
                  disabled={busy}
                  aria-label={`${row.label}: backup and send link to Discord`}
                  style={buttonStyle("discord", busy)}
                >
                  <DatabaseIcon />
                  <BellIcon />
                  Send to Discord
                </button>
              )}
              <button
                onClick={() => run(row, "download")}
                disabled={busy}
                aria-label={`${row.label}: backup and download`}
                style={buttonStyle("download", busy)}
              >
                <DownloadIcon />
                Download
              </button>
              {row.productionName ? (
                <span style={{ color: "#ffc107", fontSize: "0.85em" }}>⚠ production</span>
              ) : (
                <span />
              )}
              <StatusLine state={state} />
            </Fragment>
          );
        })}
        <span style={{ gridColumn: "1 / -1", borderTop: "1px solid #30363d" }} />
        <span>GL Staging &amp; UAT</span>
        <button
          onClick={backupAndNotify}
          disabled={notifyBusy}
          aria-label="GL Staging and UAT: backup and send links to Discord"
          style={{ ...buttonStyle("discord", notifyBusy), gridColumn: "2 / 4", justifySelf: "start" }}
        >
          <DatabaseIcon />
          <BellIcon />
          {notifyBusy ? "Starting..." : "Backup & Notify"}
        </button>
      </div>
      {notifyResult && (
        <div style={{ marginTop: "1rem", color: notifyResult.ok ? GREEN : RED }}>
          <strong>Backup:</strong> {notifyResult.message}
        </div>
      )}
    </section>
  );
}
