import { getTr } from "@/lib/i18n/server";
import Link from "next/link";
import { Activity, AlertTriangle, CheckCircle2, Cog, Database, Globe, Mail, ShieldCheck, Webhook, XCircle, type LucideIcon } from "lucide-react";
import { systemStatus, type ComponentState, type DayState, type StatusComponent } from "@/lib/services/system-status";
import { cn, formatDate } from "@/lib/utils";
import { StatusRefresh } from "./StatusRefresh";

export const dynamic = "force-dynamic";

export async function generateMetadata() {
  const tr = await getTr();
  return { title: tr("System status"), description: tr("Live status of the AIVEERA platform: verification, email delivery, webhooks and background processing.") };
}

const ICONS: Record<StatusComponent["key"], LucideIcon> = {
  platform: Globe, database: Database, verification: ShieldCheck, email: Mail, webhooks: Webhook, jobs: Cog,
};

const STATE = {
  operational: { label: "Operational", text: "text-emerald-700", badge: "bg-emerald-50 text-emerald-700 ring-emerald-600/15", dot: "bg-emerald-500", bar: "bg-emerald-500" },
  degraded: { label: "Degraded performance", text: "text-amber-700", badge: "bg-amber-50 text-amber-800 ring-amber-600/20", dot: "bg-amber-500", bar: "bg-amber-400" },
  outage: { label: "Outage", text: "text-red-700", badge: "bg-red-50 text-red-700 ring-red-600/15", dot: "bg-red-500", bar: "bg-red-500" },
} satisfies Record<ComponentState, Record<string, string>>;

const BANNER: Record<ComponentState, { title: string; text: string; icon: LucideIcon; cls: string; iconCls: string }> = {
  operational: { title: "All systems operational", text: "Every service is running normally.", icon: CheckCircle2, cls: "border-emerald-200 bg-gradient-to-r from-emerald-50 to-white", iconCls: "bg-emerald-600" },
  degraded: { title: "Some systems are degraded", text: "Part of the platform is slower or delayed. The team is aware and working on it.", icon: AlertTriangle, cls: "border-amber-200 bg-gradient-to-r from-amber-50 to-white", iconCls: "bg-amber-500" },
  outage: { title: "Service disruption", text: "Part of the platform is unavailable. The team is working to restore it.", icon: XCircle, cls: "border-red-200 bg-gradient-to-r from-red-50 to-white", iconCls: "bg-red-600" },
};

function barClass(state: DayState) {
  return state === "none" ? "bg-slate-200" : STATE[state].bar;
}

export default async function StatusPage() {
  const tr = await getTr();
  const status = await systemStatus();
  const banner = BANNER[status.overall];
  const counts = { operational: 0, degraded: 0, outage: 0 };
  for (const c of status.components) counts[c.state]++;
  const email = status.components.find((c) => c.key === "email");
  const verification = status.components.find((c) => c.key === "verification");
  const jobs = status.components.find((c) => c.key === "jobs");

  return (
    <div className="bg-canvas">
      <section className="border-b border-line bg-white">
        <div className="mk-container flex flex-col gap-4 py-10 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <p className="mk-eyebrow">{tr("Trust")}</p>
            <h1 className="mt-2 text-3xl font-semibold tracking-tight text-slate-900 sm:text-4xl">{tr("System status")}</h1>
            <p className="mt-2 text-[15px] text-slate-500">{tr("Live health of the AIVEERA platform, checked every minute.")}</p>
          </div>
          <StatusRefresh checkedAt={status.checkedAt} />
        </div>
      </section>

      <div className="mk-container space-y-6 py-10">
        {/* overall state */}
        <div className={cn("flex items-center gap-4 rounded-xl border p-5 shadow-[0_1px_2px_rgba(16,24,40,0.04)] sm:p-6", banner.cls)} role="status">
          <span className={cn("relative flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-white", banner.iconCls)}>
            {status.overall === "operational" && <span className="absolute inset-0 animate-ping rounded-full bg-emerald-500/40 [animation-duration:2.5s]" />}
            <banner.icon className="relative h-6 w-6" />
          </span>
          <div className="min-w-0">
            <p className="text-lg font-semibold text-slate-900">{tr(banner.title)}</p>
            <p className="text-[13px] text-slate-600">{tr(banner.text)}</p>
          </div>
          <div className="ml-auto hidden gap-4 text-right text-[12px] md:flex">
            {(["operational", "degraded", "outage"] as const).map((s) => (
              <div key={s}>
                <p className={cn("text-xl font-semibold tabular-nums", counts[s] ? STATE[s].text : "text-slate-300")}>{counts[s]}</p>
                <p className="text-slate-500">{tr(s === "operational" ? "Operational" : s === "degraded" ? "Degraded" : "Outage")}</p>
              </div>
            ))}
          </div>
        </div>

        {/* headline readings */}
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {[
            { icon: Database, label: "Database response", value: status.databaseMs !== null ? `${status.databaseMs} ms` : tr("Unavailable") },
            { icon: Mail, label: "Email delivery · 30 days", value: email?.uptime != null ? `${email.uptime}%` : "—" },
            { icon: ShieldCheck, label: "Verifications · 30 days", value: verification?.total != null ? verification.total.toLocaleString("en-US") : "—" },
            { icon: Activity, label: "Background jobs", value: jobs ? tr(jobs.detail) : "—" },
          ].map((m) => (
            <div key={m.label} className="mk-card p-4">
              <div className="flex items-center justify-between">
                <p className="text-[12.5px] font-medium text-slate-500">{tr(m.label)}</p>
                <span className="flex h-7 w-7 items-center justify-center rounded-md bg-brand-50 text-brand-600"><m.icon className="h-3.5 w-3.5" /></span>
              </div>
              <p className="mt-1.5 text-xl font-semibold tracking-tight text-slate-900 tabular-nums">{m.value}</p>
            </div>
          ))}
        </div>

        {/* components */}
        <div className="mk-card overflow-hidden">
          <div className="card-header">
            <h2 className="card-title">{tr("Components")}</h2>
            <div className="hidden items-center gap-4 text-[11.5px] text-slate-500 sm:flex">
              {(["operational", "degraded", "outage"] as const).map((s) => (
                <span key={s} className="flex items-center gap-1.5"><span className={cn("h-2 w-2 rounded-full", STATE[s].dot)} />{tr(s === "operational" ? "Operational" : s === "degraded" ? "Degraded" : "Outage")}</span>
              ))}
              <span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-full bg-slate-200" />{tr("No activity")}</span>
            </div>
          </div>
          <ul className="divide-y divide-line">
            {status.components.map((c) => {
              const Icon = ICONS[c.key];
              const st = STATE[c.state];
              return (
                <li key={c.key} className="px-4 py-5 sm:px-6">
                  <div className="flex items-start gap-3.5">
                    <span className="mk-icon h-9 w-9"><Icon className="h-4.5 w-4.5" /></span>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                        <p className="text-sm font-semibold text-slate-900">{tr(c.name)}</p>
                        <span className={cn("badge", st.badge)}><span className={cn("h-1.5 w-1.5 rounded-full", st.dot)} />{tr(st.label)}</span>
                      </div>
                      <p className="mt-0.5 text-[13px] text-slate-500">{tr(c.description)}</p>
                    </div>
                    <p className="hidden shrink-0 text-right text-[13px] font-medium text-slate-700 sm:block">{tr(c.detail)}</p>
                  </div>
                  <p className="mt-2 pl-[3.125rem] text-[13px] font-medium text-slate-700 sm:hidden">{tr(c.detail)}</p>
                  <div className="mt-4 pl-0 sm:pl-[3.125rem]">
                    {c.history ? (
                      <>
                        <div className="flex h-8 gap-[3px]" role="img" aria-label={tr("{0}: daily status for the last 30 days", tr(c.name))}>
                          {c.history.map((d) => (
                            <span key={d.day} title={`${formatDate(d.day)} · ${d.note}`} className={cn("flex-1 rounded-[3px] transition-opacity hover:opacity-70", barClass(d.state))} />
                          ))}
                        </div>
                        <div className="mt-1.5 flex justify-between text-[11px] text-slate-400">
                          <span>{tr("30 days ago")}</span>
                          {c.uptime != null && <span className="font-medium text-slate-500">{tr("{0}% delivered", c.uptime)}</span>}
                          <span>{tr("Today")}</span>
                        </div>
                      </>
                    ) : (
                      <p className="flex items-center gap-1.5 text-[11.5px] text-slate-400"><span className={cn("h-1.5 w-1.5 rounded-full", st.dot)} />{tr("Live check · runs on every page load")}</p>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        </div>

        <div className="grid gap-4 md:grid-cols-2">
          <div className="mk-card p-5 text-[13px] leading-relaxed text-slate-600">
            <p className="font-semibold text-slate-900">{tr("About this page")}</p>
            <p className="mt-1.5">{tr("Checks run when the page loads and refresh every minute. History comes from the platform's own verification and email records, by day in UTC. A grey day means there was no activity, not an outage.")}</p>
          </div>
          <div className="mk-card p-5 text-[13px] leading-relaxed text-slate-600">
            <p className="font-semibold text-slate-900">{tr("Monitoring integration")}</p>
            <p className="mt-1.5">{tr("Uptime monitors and load balancers can poll the machine-readable health check, which answers in JSON.")}</p>
            <a href="/api/health" className="link mt-2 inline-block font-mono text-[12.5px]">/api/health</a>
            <p className="mt-3">{tr("Experiencing a problem not shown here?")} <Link href="/contact" className="link">{tr("Contact support")}</Link></p>
          </div>
        </div>
      </div>
    </div>
  );
}
