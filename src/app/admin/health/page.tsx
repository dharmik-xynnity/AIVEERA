import { getTr } from "@/lib/i18n/server";
import { Activity, Bug, Cpu, Database as DbIcon } from "lucide-react";
import { Badge, PageHeader, StatCard } from "@/components/ui";
import { requireSuperAdmin } from "@/lib/auth/session";
import { getDb } from "@/lib/db/store";
import { sqlQuery } from "@/lib/db/postgres";
import { errorStats, listErrors } from "@/lib/services/monitoring";
import { jobStatuses, schedulerEnabled } from "@/lib/services/scheduler";
import { timeAgo } from "@/lib/utils";
import { ErrorRowActions } from "./ErrorRowActions";

export async function generateMetadata() {
  return { title: (await getTr())("System health") };
}
export const dynamic = "force-dynamic";

function formatUptime(seconds: number) {
  const d = Math.floor(seconds / 86400), h = Math.floor((seconds % 86400) / 3600), m = Math.floor((seconds % 3600) / 60);
  return d ? `${d}d ${h}h` : h ? `${h}h ${m}m` : `${m}m`;
}

export default async function HealthPage({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const tr = await getTr();
  await requireSuperAdmin();
  const sp = await searchParams;
  const showResolved = sp.resolved === "1";
  const db = await getDb();
  const t0 = performance.now();
  let dbOk = true;
  try { await sqlQuery("SELECT 1"); } catch { dbOk = false; }
  const dbMs = Math.round(performance.now() - t0);
  const [stats, errors, jobs] = await Promise.all([errorStats(), listErrors({ includeResolved: showResolved }), jobStatuses()]);
  const mem = process.memoryUsage();

  return (
    <div className="space-y-6">
      <PageHeader title={tr("System health")} description={tr("Errors recorded across the platform (server and browser), grouped into issues, plus runtime status. New issues email the support address when alerts are on (Platform & security).")} />
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard label={tr("Database")} value={dbOk ? tr("Healthy") : tr("Unreachable")} icon={DbIcon} tone={dbOk ? "green" : "red"} hint={tr("{0} ms round trip", dbMs)} />
        <StatCard label={tr("Open issues")} value={stats.open} icon={Bug} tone={stats.open ? "red" : "green"} hint={tr("{0} recorded in total", stats.total)} />
        <StatCard label={tr("Errors · last 24h")} value={stats.last24h} icon={Activity} tone={stats.last24h ? "amber" : "green"} />
        <StatCard label={tr("Server")} value={formatUptime(process.uptime())} icon={Cpu} tone="slate" hint={tr("Node {0} · {1} MB memory", process.version, Math.round(mem.rss / 1048576))} />
      </div>
      <p className="text-xs text-slate-500">
        {tr("Logs are stored in the database only. Retention: audit {0} d · verifications {1} d · emails {2} d · error alerts {3}.", db.settings.retentionAuditDays || "∞", db.settings.retentionVerificationDays || "∞", db.settings.retentionEmailDays || "∞", db.settings.errorAlertsEnabled ? "on" : tr("off"))}
      </p>

      <div className="card overflow-hidden">
        <div className="card-header">
          <h2 className="card-title">{tr("Scheduled jobs")}</h2>
          <Badge tone={schedulerEnabled() ? "green" : "amber"}>{schedulerEnabled() ? tr("Running on the app servers") : tr("External scheduler")}</Badge>
        </div>
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>{tr("Job")}</th><th>{tr("Schedule")}</th><th>{tr("Last run")}</th><th>{tr("Result")}</th><th className="text-right">{tr("Runs")}</th></tr></thead>
            <tbody>
              {jobs.map((j) => (
                <tr key={j.name}>
                  <td><p className="font-medium text-slate-900">{tr(j.label)}</p><p className="text-xs text-slate-500">{tr(j.description)}</p></td>
                  <td className="text-xs whitespace-nowrap">{tr.message(j.schedule)}</td>
                  <td className="text-xs whitespace-nowrap">{j.startedAt ? tr.message(timeAgo(j.startedAt)) : tr("Not yet")}</td>
                  <td>{j.status ? <><Badge tone={j.status === "ok" ? "green" : j.status === "failed" ? "red" : "blue"}>{tr(j.status)}</Badge>{j.result && <p className="mt-0.5 text-xs text-slate-500">{tr.message(j.result)}</p>}</> : <span className="text-xs text-slate-400">—</span>}</td>
                  <td className="text-right tabular-nums">{j.runs.toLocaleString("en-US")}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="card overflow-hidden">
        <div className="card-header">
          <h2 className="card-title">{showResolved ? tr("All issues") : tr("Open issues")}</h2>
          <a href={showResolved ? "/admin/health" : "/admin/health?resolved=1"} className="text-sm font-medium text-brand-600">{showResolved ? tr("Show open only") : tr("Include resolved")}</a>
        </div>
        {errors.length === 0 ? (
          <p className="px-5 py-10 text-center text-sm text-slate-500">{tr("No {0}errors. Everything is running smoothly.", showResolved ? "" : tr("open "))}</p>
        ) : (
          <ul className="divide-y divide-slate-100">
            {errors.map((e) => (
              <li key={e.fingerprint} className="px-5 py-3">
                <div className="flex flex-wrap items-start gap-3">
                  <span className={`mt-0.5 rounded px-1.5 py-0.5 text-[11px] font-medium ${e.kind === "server" ? "bg-red-50 text-red-700" : "bg-amber-50 text-amber-800"}`}>{e.kind === "server" ? tr("Server") : tr("Browser")}</span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium text-slate-900" title={tr.message(e.message)}>{tr.message(e.message)}</p>
                    <p className="text-xs text-slate-500">{tr("{0} · {1} time{2} · last {3} · first {4}", [e.method, e.path].filter(Boolean).join(" ") || "—", e.count.toLocaleString("en-US"), e.count === 1 ? "" : "s", tr.message(timeAgo(e.lastSeen)), tr.message(timeAgo(e.firstSeen)))}{e.digest ? <>{" "}{tr("· ref {0}", <code className="mono">{e.digest}</code>)}</> : null}{e.resolvedAt ? tr(" · resolved") : ""}</p>
                    {e.stack && (
                      <details className="mt-1">
                        <summary className="cursor-pointer text-xs text-brand-700">{tr("Stack trace")}</summary>
                        <pre className="mt-1 max-h-64 overflow-auto rounded-lg bg-slate-50 p-2 font-mono text-[11px] text-slate-700">{e.stack}</pre>
                      </details>
                    )}
                  </div>
                  <ErrorRowActions fingerprint={e.fingerprint} resolved={Boolean(e.resolvedAt)} />
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
