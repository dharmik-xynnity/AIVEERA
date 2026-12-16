import crypto from "node:crypto";
import { sqlQuery } from "@/lib/db/postgres";

/**
 * Built-in error monitoring. Errors (server requests, server actions, browser crashes) are grouped by a fingerprint
 * of their message and top stack frame, counted, and shown in Admin → System health. A new (or reopened) error emails
 * the platform support address, at most once an hour per error, when alerts are enabled.
 * Recording never throws: monitoring must not break the request that failed.
 */

export interface ErrorReport {
  kind: "server" | "client";
  message: string;
  stack?: string | null;
  path?: string | null;
  method?: string | null;
  digest?: string | null;
}

const ALERT_INTERVAL_MS = 3600_000;

function normalize(message: string) {
  // ids, numbers and quoted values vary between occurrences of the same bug
  return message.replace(/\b[0-9a-f]{8,}\b/gi, "#").replace(/\d+/g, "#").replace(/(["'`]).*?\1/g, "…").slice(0, 300);
}

function topFrame(stack?: string | null) {
  return (stack ?? "").split("\n").find((l) => /^\s*at\s/.test(l) && !l.includes("node_modules"))?.trim() ?? "";
}

export async function recordError(report: ErrorReport) {
  try {
    const message = (report.message || "Unknown error").slice(0, 2000);
    const fingerprint = crypto.createHash("sha256").update(`${report.kind}|${normalize(message)}|${topFrame(report.stack)}`).digest("hex").slice(0, 32);
    const { rows } = await sqlQuery<{ count: number; first_seen: Date; notified_at: Date | null; inserted: boolean; reopened: boolean }>(
      `INSERT INTO error_events (fingerprint, kind, message, stack, path, method, digest)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT (fingerprint) DO UPDATE SET
         count = error_events.count + 1, last_seen = now(), message = EXCLUDED.message,
         stack = coalesce(EXCLUDED.stack, error_events.stack), path = coalesce(EXCLUDED.path, error_events.path),
         method = coalesce(EXCLUDED.method, error_events.method), digest = coalesce(EXCLUDED.digest, error_events.digest),
         resolved_at = NULL
       RETURNING count, first_seen, notified_at, (xmax = 0) AS inserted, false AS reopened`,
      [fingerprint, report.kind, message, report.stack?.slice(0, 8000) ?? null, report.path?.slice(0, 500) ?? null, report.method ?? null, report.digest ?? null],
    );
    const row = rows[0];
    if (!row) return;
    const due = !row.notified_at || Date.now() - new Date(row.notified_at).getTime() > ALERT_INTERVAL_MS;
    if (due) await alert(fingerprint, message, report, row.count, new Date(row.first_seen));
  } catch (e) {
    console.error("[monitoring] could not record error:", (e as Error).message);
  }
}

async function alert(fingerprint: string, message: string, report: ErrorReport, count: number, firstSeen: Date) {
  const { getDb, mutate } = await import("@/lib/db/store");
  const db = await getDb();
  if (!db.settings.errorAlertsEnabled || !db.settings.supportEmail) return;
  const { queueEmail } = await import("@/lib/services/mail");
  const { appUrl } = await import("@/lib/utils");
  await mutate((d) => {
    queueEmail(d, "error_alert", d.settings.supportEmail, {
      platformName: d.settings.platformName, message: message.slice(0, 200), where: `${report.kind}${report.method ? ` ${report.method}` : ""} ${report.path ?? ""}`.trim(),
      firstSeen: firstSeen.toISOString(), count: String(count), link: `${appUrl()}/admin/health`,
    });
  });
  await sqlQuery("UPDATE error_events SET notified_at = now() WHERE fingerprint = $1", [fingerprint]);
}

export interface ErrorEventRow {
  fingerprint: string;
  kind: "server" | "client";
  message: string;
  stack: string | null;
  path: string | null;
  method: string | null;
  digest: string | null;
  count: number;
  firstSeen: string;
  lastSeen: string;
  resolvedAt: string | null;
}

export async function listErrors(opts: { includeResolved?: boolean; limit?: number } = {}): Promise<ErrorEventRow[]> {
  const { rows } = await sqlQuery(
    `SELECT * FROM error_events ${opts.includeResolved ? "" : "WHERE resolved_at IS NULL"} ORDER BY last_seen DESC LIMIT $1`,
    [opts.limit ?? 100],
  );
  return rows.map((r) => ({
    fingerprint: r.fingerprint, kind: r.kind, message: r.message, stack: r.stack, path: r.path, method: r.method, digest: r.digest,
    count: Number(r.count), firstSeen: new Date(r.first_seen).toISOString(), lastSeen: new Date(r.last_seen).toISOString(),
    resolvedAt: r.resolved_at ? new Date(r.resolved_at).toISOString() : null,
  }));
}

export async function errorStats() {
  const { rows } = await sqlQuery<{ open: string; last24h: string; total: string }>(
    `SELECT count(*) FILTER (WHERE resolved_at IS NULL) AS open,
            coalesce(sum(count) FILTER (WHERE last_seen > now() - interval '24 hours'), 0) AS last24h,
            count(*) AS total
     FROM error_events`,
  );
  return { open: Number(rows[0]?.open ?? 0), last24h: Number(rows[0]?.last24h ?? 0), total: Number(rows[0]?.total ?? 0) };
}

export async function setErrorResolved(fingerprint: string, resolved: boolean) {
  await sqlQuery(`UPDATE error_events SET resolved_at = ${resolved ? "now()" : "NULL"} WHERE fingerprint = $1`, [fingerprint]);
}

/** Resolved errors are removed after 90 days (called by the retention job). */
export async function purgeResolvedErrors() {
  const { rowCount } = await sqlQuery("DELETE FROM error_events WHERE resolved_at IS NOT NULL AND resolved_at < now() - interval '90 days'");
  return rowCount ?? 0;
}
