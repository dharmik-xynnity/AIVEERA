import { sqlQuery } from "@/lib/db/postgres";
import { JOBS, schedulerEnabled } from "@/lib/services/scheduler";

/**
 * Public system status (/status). Only what the platform can measure itself, and nothing internal (no error text,
 * hosts, memory or job output):
 *  - live checks: database round trip, background job health, the webhook retry queue being worked;
 *  - 30-day history where a log exists: certificate verification (requests served per day) and email delivery
 *    (sends that failed per day; bounces are the recipient's address, not the service).
 * Webhook failures are usually the customer's endpoint, so they do not count against the service.
 * The result is cached briefly so the public page cannot be used to load the database.
 */

export type ComponentState = "operational" | "degraded" | "outage";
export type DayState = ComponentState | "none";

export interface StatusDay {
  day: string;
  state: DayState;
  note: string;
}

export interface StatusComponent {
  key: "platform" | "database" | "verification" | "email" | "webhooks" | "jobs";
  name: string;
  description: string;
  state: ComponentState;
  /** one-line reading shown next to the state */
  detail: string;
  /** 30 days, oldest first; null for components with a live check only */
  history: StatusDay[] | null;
  /** share of good days or deliveries over the history window, as a percentage */
  uptime: number | null;
  /** events in the history window (verifications, emails sent), when the component counts them */
  total?: number;
}

export interface SystemStatus {
  overall: ComponentState;
  checkedAt: string;
  databaseMs: number | null;
  components: StatusComponent[];
}

const HISTORY_DAYS = 30;
const CACHE_MS = 30_000;

const cache = globalThis as typeof globalThis & { __aiveeraStatus?: { at: number; value: SystemStatus } };

const rank: Record<ComponentState, number> = { operational: 0, degraded: 1, outage: 2 };
export const worst = (states: ComponentState[]): ComponentState => states.reduce<ComponentState>((w, s) => (rank[s] > rank[w] ? s : w), "operational");

/** The last HISTORY_DAYS calendar days (UTC), oldest first, as YYYY-MM-DD. */
export function historyDays(now = new Date(), days = HISTORY_DAYS) {
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  return Array.from({ length: days }, (_, i) => new Date(today - (days - 1 - i) * 86_400_000).toISOString().slice(0, 10));
}

/** Email health from sends and failures: a few failed sends are normal, a share of them is not. */
export function emailState(total: number, failed: number): ComponentState {
  if (!total) return "operational";
  const rate = failed / total;
  if (failed >= 5 && rate >= 0.5) return "outage";
  if (failed >= 3 && rate >= 0.05) return "degraded";
  return "operational";
}

const dayKey = (v: unknown) => (v instanceof Date ? v.toISOString() : String(v)).slice(0, 10);

async function measure(): Promise<SystemStatus> {
  const checkedAt = new Date().toISOString();
  const days = historyDays();
  const components: StatusComponent[] = [];

  // database round trip: everything else depends on it
  let databaseMs: number | null = null;
  try {
    const t0 = performance.now();
    await sqlQuery("SELECT 1");
    databaseMs = Math.max(1, Math.round(performance.now() - t0));
  } catch {
    databaseMs = null;
  }
  const dbUp = databaseMs !== null;

  components.push({
    key: "platform", name: "Website & console", description: "Public pages, sign-in and the organization console.",
    state: "operational", detail: "Responding", history: null, uptime: null,
  });
  components.push({
    key: "database", name: "Data platform", description: "Storage for certificates, accounts and records.",
    state: !dbUp ? "outage" : databaseMs! > 750 ? "degraded" : "operational",
    detail: dbUp ? `${databaseMs} ms response` : "Not reachable", history: null, uptime: null,
  });

  if (!dbUp) {
    const down = (key: StatusComponent["key"], name: string, description: string): StatusComponent => ({ key, name, description, state: "outage", detail: "Unavailable", history: null, uptime: null });
    components.push(
      down("verification", "Certificate verification", "Public verification by QR code, link, ID, PDF and API."),
      down("email", "Email delivery", "Certificate, sign-in and notification emails."),
      down("webhooks", "Webhooks & API events", "Signed event delivery to connected systems."),
      down("jobs", "Background processing", "Scheduled issuance, reminders, LMS sync and maintenance."),
    );
    return { overall: "outage", checkedAt, databaseMs, components };
  }

  const since = `${days[0]}T00:00:00Z`;
  const [verifyRows, emailRows, backlog, jobRows] = await Promise.all([
    sqlQuery<{ d: string; total: number }>(
      "SELECT date_trunc('day', verified_at AT TIME ZONE 'UTC')::date AS d, count(*)::int AS total FROM verification_logs WHERE verified_at >= $1 GROUP BY 1",
      [since],
    ).then((r) => r.rows).catch(() => null),
    sqlQuery<{ d: string; total: number; failed: number }>(
      "SELECT date_trunc('day', created_at AT TIME ZONE 'UTC')::date AS d, count(*)::int AS total, (count(*) FILTER (WHERE status = 'failed'))::int AS failed FROM emails WHERE created_at >= $1 AND status <> 'captured' GROUP BY 1",
      [since],
    ).then((r) => r.rows).catch(() => null),
    // retries that should have gone out more than 10 minutes ago: the retry job is not keeping up
    sqlQuery<{ overdue: number }>("SELECT count(*)::int AS overdue FROM webhook_deliveries WHERE next_retry_at < now() - interval '10 minutes'")
      .then((r) => Number(r.rows[0]?.overdue ?? 0)).catch(() => null),
    sqlQuery<{ name: string; last_started_at: Date | null; last_status: string | null }>("SELECT name, last_started_at, last_status FROM scheduled_jobs")
      .then((r) => r.rows).catch(() => null),
  ]);

  // verification: requests served per day
  {
    const byDay = new Map((verifyRows ?? []).map((r) => [dayKey(r.d), Number(r.total)]));
    const total = [...byDay.values()].reduce((a, b) => a + b, 0);
    components.push({
      key: "verification", name: "Certificate verification", description: "Public verification by QR code, link, ID, PDF and API.",
      state: verifyRows ? "operational" : "degraded",
      detail: verifyRows ? `${total.toLocaleString("en-US")} checks in 30 days` : "History unavailable",
      history: verifyRows ? days.map((d) => {
        const n = byDay.get(d) ?? 0;
        return { day: d, state: n ? "operational" : "none", note: n ? `${n.toLocaleString("en-US")} verifications` : "No verifications" };
      }) : null,
      uptime: null,
      total,
    });
  }

  // email: failed sends per day
  {
    const byDay = new Map((emailRows ?? []).map((r) => [dayKey(r.d), { total: Number(r.total), failed: Number(r.failed) }]));
    const sums = [...byDay.values()].reduce((a, b) => ({ total: a.total + b.total, failed: a.failed + b.failed }), { total: 0, failed: 0 });
    const last24 = byDay.get(days[days.length - 1]!) ?? { total: 0, failed: 0 };
    components.push({
      key: "email", name: "Email delivery", description: "Certificate, sign-in and notification emails.",
      state: emailRows ? emailState(last24.total, last24.failed) : "degraded",
      detail: !emailRows ? "History unavailable" : sums.total ? `${(((sums.total - sums.failed) / sums.total) * 100).toFixed(sums.failed ? 2 : 0)}% delivered in 30 days` : "No emails sent in 30 days",
      history: emailRows ? days.map((d) => {
        const v = byDay.get(d);
        if (!v || !v.total) return { day: d, state: "none", note: "No emails sent" };
        return { day: d, state: emailState(v.total, v.failed), note: `${v.total.toLocaleString("en-US")} sent${v.failed ? `, ${v.failed} failed` : ""}` };
      }) : null,
      uptime: emailRows && sums.total ? Math.round(((sums.total - sums.failed) / sums.total) * 10000) / 100 : null,
      total: sums.total,
    });
  }

  // webhooks: is the retry queue being worked?
  components.push({
    key: "webhooks", name: "Webhooks & API events", description: "Signed event delivery to connected systems.",
    state: backlog === null ? "degraded" : backlog > 0 ? "degraded" : "operational",
    detail: backlog === null ? "Queue unavailable" : backlog > 0 ? `${backlog} deliveries waiting to be retried` : "Delivering on schedule",
    history: null, uptime: null,
  });

  // background jobs: last run failed, or a frequent job stopped running
  {
    const rows = new Map((jobRows ?? []).map((r) => [r.name, r]));
    const now = Date.now();
    let unhealthy = 0;
    for (const job of JOBS) {
      const r = rows.get(job.name);
      if (r?.last_status === "failed") unhealthy++;
      else if (schedulerEnabled() && job.everyMinutes <= 60 && r?.last_started_at && now - new Date(r.last_started_at).getTime() > Math.max(15, job.everyMinutes * 3) * 60_000) unhealthy++;
    }
    components.push({
      key: "jobs", name: "Background processing", description: "Scheduled issuance, reminders, LMS sync and maintenance.",
      state: jobRows === null ? "degraded" : unhealthy === 0 ? "operational" : unhealthy >= Math.ceil(JOBS.length / 2) ? "outage" : "degraded",
      detail: jobRows === null ? "Status unavailable" : unhealthy ? `${JOBS.length - unhealthy} of ${JOBS.length} jobs healthy` : `All ${JOBS.length} jobs healthy`,
      history: null, uptime: null,
    });
  }

  return { overall: worst(components.map((c) => c.state)), checkedAt, databaseMs, components };
}

export async function systemStatus(): Promise<SystemStatus> {
  const hit = cache.__aiveeraStatus;
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.value;
  const value = await measure();
  cache.__aiveeraStatus = { at: Date.now(), value };
  return value;
}
