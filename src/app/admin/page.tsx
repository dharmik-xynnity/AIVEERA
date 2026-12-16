import { getTr } from "@/lib/i18n/server";
import Link from "next/link";
import { locationName } from "@/lib/services/countries";
import { Activity, Building2, FileBadge, Flag, ShieldAlert, Users } from "lucide-react";
import { BarsChart, DonutChart, TrendChart } from "@/components/charts";
import { Badge, OrgAvatar, PageHeader, StatCard } from "@/components/ui";
import { requireSuperAdmin } from "@/lib/auth/session";
import { getDb } from "@/lib/db/store";
import { certificateStats, countByMonth, dailySeries, groupCount, monthlySeries } from "@/lib/services/analytics";
import { suspiciousActivity, verificationStats } from "@/lib/db/logs";
import { formatDate, formatNumber, timeAgo } from "@/lib/utils";
import { isIssued } from "@/lib/certificate/status";

export async function generateMetadata() {
  return { title: (await getTr())("Platform overview") };
}

export default async function AdminOverview() {
  const tr = await getTr();
  await requireSuperAdmin();
  const db = await getDb();
  const s = certificateStats(db, null);
  const pending = db.organizations.filter((o) => o.verificationStatus === "pending");
  const since30 = new Date(Date.now() - 30 * 86400000);
  const [verif, suspicious] = await Promise.all([verificationStats(null, since30), suspiciousActivity(db.settings.notFoundThreshold)]);
  const orgCerts = groupCount(db.certificates.filter((c) => isIssued(c)), (c) => c.organizationId).slice(0, 6).map((g) => ({ label: db.organizations.find((o) => o.id === g.name)?.name.split(" ").slice(0, 2).join(" ") ?? "?", count: g.value }));
  const planMix = groupCount(db.organizations, (o) => o.planId);
  return (
    <div>
      <PageHeader title={tr("Platform overview")} description={tr("Health, growth and trust signals across every organization on AIVEERA.")} />
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-6">
        <StatCard label={tr("Organizations")} value={db.organizations.length} icon={Building2} hint={tr("{0} pending approval", pending.length)} />
        <StatCard label={tr("Users")} value={db.users.length} icon={Users} tone="violet" hint={tr("{0} suspended", db.users.filter((u) => u.status === "suspended").length)} />
        <StatCard label={tr("Certificates")} value={formatNumber(s.issued)} icon={FileBadge} tone="green" hint={tr("{0} this month", formatNumber(s.thisMonth))} />
        <StatCard label={tr("Verifications")} value={formatNumber(verif.allTime)} icon={Activity} tone="brand" hint={tr("{0} in 30 days", formatNumber(verif.total))} />
        <StatCard label={tr("Revoked")} value={formatNumber(s.revoked)} icon={ShieldAlert} tone="red" hint={tr("{0} suspended", s.suspended)} />
        <StatCard label={tr("Fraud reports")} value={db.fraudReports.filter((r) => r.status === "open" || r.status === "investigating").length} icon={Flag} tone="amber" hint={tr("{0} suspicious IPs", suspicious.length)} />
      </div>
      <div className="mt-6 grid gap-6 xl:grid-cols-3">
        <div className="card xl:col-span-2">
          <div className="card-header"><h2 className="card-title">{tr("Verification volume (30 days)")}</h2><Link href="/admin/verifications" className="text-sm font-medium text-brand-600">{tr("Monitor →")}</Link></div>
          <div className="card-body"><TrendChart data={dailySeries(verif.byDay, 30)} name="Verifications" /></div>
        </div>
        <div className="card">
          <div className="card-header"><h2 className="card-title">{tr("Plan distribution")}</h2></div>
          <div className="card-body"><DonutChart height={160} data={planMix} /></div>
        </div>
      </div>
      <div className="mt-6 grid gap-6 xl:grid-cols-3">
        <div className="card">
          <div className="card-header"><h2 className="card-title">{tr("Pending organization approvals")}</h2></div>
          <ul className="divide-y divide-slate-100">
            {pending.map((o) => (
              <li key={o.id} className="flex items-center gap-3 px-5 py-3">
                <OrgAvatar name={o.name} logo={o.logo} size={32} />
                <div className="min-w-0 flex-1"><p className="truncate text-sm font-medium">{o.name}</p><p className="text-xs text-slate-500">{tr("Registered {0}", tr.message(timeAgo(o.createdAt)))}</p></div>
                <Link href={`/admin/organizations/${o.id}`} className="btn-secondary btn-sm">{tr("Review")}</Link>
              </li>
            ))}
            {!pending.length && <li className="px-5 py-8 text-center text-sm text-slate-500">{tr("No organizations awaiting review.")}</li>}
          </ul>
        </div>
        <div className="card">
          <div className="card-header"><h2 className="card-title">{tr("Suspicious verification activity")}</h2></div>
          <ul className="divide-y divide-slate-100">
            {suspicious.slice(0, 5).map((x) => (
              <li key={x.ip} className="px-5 py-3 text-sm">
                <div className="flex items-center justify-between"><span className="mono">{x.ip}</span><Badge tone="red">{tr("{0} not found", x.notFound)}</Badge></div>
                <p className="mt-0.5 truncate text-xs text-slate-500">{locationName(db, x.country)} · {x.ua} · {tr.message(timeAgo(x.last))}</p>
              </li>
            ))}
            {!suspicious.length && <li className="px-5 py-8 text-center text-sm text-slate-500">{tr("No anomalies detected.")}</li>}
          </ul>
        </div>
        <div className="card">
          <div className="card-header"><h2 className="card-title">{tr("Top issuers")}</h2></div>
          <div className="card-body"><BarsChart horizontal data={orgCerts} height={210} name="Certificates" /></div>
        </div>
      </div>
      <div className="card mt-6">
        <div className="card-header"><h2 className="card-title">{tr("Certificate issuance (12 months)")}</h2><span className="text-xs text-slate-500">{tr("Since {0}", formatDate(db.certificates.reduce((a, c) => (c.issuedAt < a ? c.issuedAt : a), new Date().toISOString().slice(0, 10))))}</span></div>
        <div className="card-body"><BarsChart data={monthlySeries(countByMonth(db.certificates.filter((c) => c.issuedTimestamp).map((c) => c.issuedTimestamp!)), 12)} name="Issued" height={220} color="#10b981" /></div>
      </div>
    </div>
  );
}
