import { sqlQuery } from "@/lib/db/postgres";
import { runExpiryReminders } from "@/lib/services/reminders";
import { runRetention } from "@/lib/services/retention";
import { endExpiredPlans, sendRenewalReminders, startScheduledPeriods } from "@/lib/services/razorpay";
import { endExpiredContracts, sendContractReminders } from "@/lib/services/contracts";
import { refreshInrRate } from "@/lib/services/ledger";
import { retryDueWebhooks } from "@/lib/services/webhooks";
import { runSigningCertificateReminders } from "@/lib/pdf-signing/service";
import { runDueScheduledIssuance } from "@/lib/services/scheduled-issuance";
import { runSignatureReminders } from "@/lib/services/signatures";
import { runLmsJob } from "@/lib/services/lms";

/**
 * Background jobs. Every server checks once a minute (started in src/instrumentation.ts); the server that claims a run in
 * scheduled_jobs does the work, so a job runs once however many servers there are. Set AIVEERA_SCHEDULER=off to run the
 * jobs from an external scheduler through /api/cron/* instead.
 */
export interface ScheduledJob {
  name: string;
  label: string;
  description: string;
  /** minutes between runs; daily jobs run at or after `hourUtc` */
  everyMinutes: number;
  hourUtc?: number;
  run: () => Promise<string>;
}

export const JOBS: ScheduledJob[] = [
  {
    name: "webhook-retries", label: "Webhook retries", description: "Sends failed webhook deliveries again when their next attempt is due.", everyMinutes: 1,
    run: async () => `${await retryDueWebhooks(50)} retried`,
  },
  {
    name: "scheduled-issuance", label: "Scheduled issuance", description: "Issues due scheduled certificates, batches, and recurring group schedules.", everyMinutes: 1,
    run: async () => {
      const r = await runDueScheduledIssuance();
      return `${r.issued} issued, ${r.movedToDraft} draft, ${r.schedulesRan} recurring`;
    },
  },
  {
    name: "expiry-reminders", label: "Expiry reminders", description: "Emails holders whose certificates expire soon.", everyMinutes: 24 * 60, hourUtc: 6,
    run: async () => `${await runExpiryReminders()} sent`,
  },
  {
    name: "signing-certificates", label: "PDF signing certificates", description: "Emails admins 30 days before an uploaded PDF signing certificate expires and renews the generated platform certificate.", everyMinutes: 24 * 60, hourUtc: 6,
    run: () => runSigningCertificateReminders(),
  },
  {
    name: "signature-reminders", label: "Signature reminders", description: "Reminds signatories whose signature is still missing, every 2 days, at most 3 times.", everyMinutes: 24 * 60, hourUtc: 7,
    run: async () => `${await runSignatureReminders()} sent`,
  },
  {
    name: "lms-sync", label: "LMS completion check", description: "Reads course completions from connected Moodle and Canvas sites and issues the certificates still missing (AV-79).", everyMinutes: 15,
    run: () => runLmsJob(),
  },
  {
    name: "retention", label: "Data retention", description: "Archives and removes logs older than the retention periods.", everyMinutes: 24 * 60, hourUtc: 2,
    run: async () => {
      const r = await runRetention({ user: null, organizationId: null, client: null });
      const total = Object.values(r.removed).reduce((a, b) => a + b, 0);
      const errTables = r.errors ? Object.keys(r.errors) : [];
      return errTables.length ? `${total} records removed (errors: ${errTables.join(", ")})` : `${total} records removed`;
    },
  },
  {
    name: "plan-expiry", label: "Plan expiry", description: "Starts plan changes paid in advance, emails renewal reminders and moves organizations whose prepaid plan ended back to the free plan.", everyMinutes: 60,
    run: async () => `${await startScheduledPeriods()} started, ${await sendRenewalReminders()} reminders, ${await endExpiredPlans()} ended, ${await sendContractReminders()} contract reminders, ${await endExpiredContracts()} contracts ended`,
  },
  {
    name: "exchange-rate", label: "Rupee rate", description: "Fetches the day's US dollar to rupee rate when automatic rates are on (Admin → Payments).", everyMinutes: 360,
    run: async () => { const rate = await refreshInrRate(); return rate ? `1 USD = ₹${rate}` : "automatic rate off"; },
  },
  {
    name: "cleanup", label: "Housekeeping", description: "Clears expired rate-limit counters and old change-feed rows.", everyMinutes: 60,
    run: async () => {
      const limits = await sqlQuery("DELETE FROM rate_limits WHERE expires_at < now()");
      const changes = await sqlQuery("DELETE FROM data_changes WHERE changed_at < now() - interval '24 hours'");
      return `${(limits.rowCount ?? 0) + (changes.rowCount ?? 0)} rows cleared`;
    },
  },
];

/** A run that never finished (server stopped) may be claimed again after this. */
const STUCK_MINUTES = 60;

/** The latest moment a job should have started by. */
export function dueSince(job: Pick<ScheduledJob, "everyMinutes" | "hourUtc">, now: Date): Date {
  if (job.hourUtc === undefined) return new Date(now.getTime() - job.everyMinutes * 60_000 + 5_000);
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), job.hourUtc);
  return new Date(now.getTime() >= today ? today : today - 864e5);
}

/** Takes the run if it is due and nobody else has it. */
async function claim(job: ScheduledJob, now: Date) {
  await sqlQuery("INSERT INTO scheduled_jobs (name) VALUES ($1) ON CONFLICT DO NOTHING", [job.name]);
  const res = await sqlQuery(
    `UPDATE scheduled_jobs SET last_started_at = now(), last_status = 'running', run_count = run_count + 1
     WHERE name = $1 AND (last_started_at IS NULL OR last_started_at < $2)
       AND (last_status IS DISTINCT FROM 'running' OR last_started_at < now() - make_interval(mins => $3)) RETURNING name`,
    [job.name, dueSince(job, now).toISOString(), STUCK_MINUTES]);
  return (res.rowCount ?? 0) > 0;
}

export async function runDueJobs(now = new Date()): Promise<string[]> {
  const ran: string[] = [];
  for (const job of JOBS) {
    if (!(await claim(job, now))) continue;
    ran.push(job.name);
    let status: "ok" | "failed" = "ok";
    let result: string;
    try {
      result = await job.run();
    } catch (error) {
      status = "failed";
      result = (error as Error).message.slice(0, 500);
      console.error(`[scheduler] ${job.name} failed:`, error);
    }
    await sqlQuery("UPDATE scheduled_jobs SET last_finished_at = now(), last_status = $2, last_result = $3 WHERE name = $1", [job.name, status, result]);
  }
  return ran;
}

export interface JobStatus {
  name: string;
  label: string;
  description: string;
  schedule: string;
  startedAt: string | null;
  status: string | null;
  result: string | null;
  runs: number;
}

export async function jobStatuses(): Promise<JobStatus[]> {
  const rows = new Map((await sqlQuery("SELECT * FROM scheduled_jobs")).rows.map((r) => [r.name as string, r]));
  return JOBS.map((job) => {
    const r = rows.get(job.name);
    return {
      name: job.name, label: job.label, description: job.description,
      schedule: job.hourUtc === undefined ? (job.everyMinutes === 1 ? "Every minute" : `Every ${job.everyMinutes} minutes`) : `Daily at ${String(job.hourUtc).padStart(2, "0")}:00 UTC`,
      startedAt: r?.last_started_at ? new Date(r.last_started_at).toISOString() : null, status: r?.last_status ?? null, result: r?.last_result ?? null, runs: Number(r?.run_count ?? 0),
    };
  });
}

export const schedulerEnabled = () => process.env.AIVEERA_SCHEDULER !== "off";

/** Starts the once-a-minute check (one per process). */
export function startScheduler() {
  const g = globalThis as typeof globalThis & { __aiveeraScheduler?: NodeJS.Timeout };
  if (!schedulerEnabled() || g.__aiveeraScheduler) return;
  let busy = false;
  const tick = async () => {
    if (busy) return;
    busy = true;
    try {
      await runDueJobs();
    } catch (error) {
      console.error("[scheduler]", (error as Error).message);
    } finally {
      busy = false;
    }
  };
  g.__aiveeraScheduler = setInterval(tick, 60_000);
  g.__aiveeraScheduler.unref();
  setTimeout(tick, 15_000).unref();
}
