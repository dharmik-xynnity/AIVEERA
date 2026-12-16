import { getTr } from "@/lib/i18n/server";
import Link from "next/link";
import { Activity, Ban, CircleCheck, Clock, FilePlus2, FileBadge, FileSpreadsheet, Hourglass, ShieldCheck } from "lucide-react";
import { Alert, PageHeader, StatCard, StatusBadge, Badge } from "@/components/ui";
import { DonutChart, TrendChart, BarsChart } from "@/components/charts";
import { requireOrgSession } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/rbac";
import { getDb } from "@/lib/db/store";
import { recentVerifications, verificationStats } from "@/lib/db/logs";
import { certificateStats, countByMonth, dailySeries, monthlySeries } from "@/lib/services/analytics";
import { effectiveCertificateLimit, getPlan, monthlyIssued } from "@/lib/services/plans";
import { effectiveStatus } from "@/lib/certificate/status";
import { formatDate, formatNumber, timeAgo } from "@/lib/utils";

export async function generateMetadata() {
  return { title: (await getTr())("Dashboard") };
}

const RESULT_TONE = { valid: "green", expired: "amber", revoked: "red", replaced: "violet", suspended: "amber", invalid: "red", not_found: "red" } as const;

export default async function Dashboard({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const tr = await getTr();
  const sp = await searchParams;
  const { user, org } = await requireOrgSession();
  const db = await getDb();
  const stats = certificateStats(db, org.id);
  const plan = getPlan(db, org);
  const certLimit = effectiveCertificateLimit(db, org);
  const used = monthlyIssued(db, org.id);
  const certs = db.certificates.filter((c) => c.organizationId === org.id);
  const [verifications, recentLogs] = await Promise.all([verificationStats(org.id, new Date(Date.now() - 30 * 86400000)), recentVerifications(org.id, 8)]);
  const issuance = monthlySeries(countByMonth(certs.filter((c) => c.issuedTimestamp).map((c) => c.issuedTimestamp!)), 12);
  const verif = dailySeries(verifications.byDay, 30);
  const recent = [...certs].sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1)).slice(0, 7);
  const top = [...certs].sort((a, b) => b.verificationCount - a.verificationCount).slice(0, 5);
  const expiringSoon = certs.filter((c) => {
    if (effectiveStatus(c) !== "valid" || !c.expiresAt) return false;
    const days = (new Date(c.expiresAt).getTime() - Date.now()) / 86400000;
    return days >= 0 && days <= 30;
  }).length;
  const canCreate = hasPermission(user, "certificates.create");

  return (
    <div>
      <PageHeader
        title={tr("Welcome back, {0}", user.name.split(" ")[0])}
        description={tr("Here's what's happening with {0}'s certificates.", org.name)}
        actions={
          canCreate && (
            <>
              <Link href="/app/bulk" className="btn-secondary">
                <FileSpreadsheet className="h-4 w-4" />{" "}{tr("Bulk issue")}
              </Link>
              <Link href="/app/certificates/new" className="btn-primary">
                <FilePlus2 className="h-4 w-4" />{" "}{tr("Issue certificate")}
              </Link>
            </>
          )
        }
      />
      {sp.denied && <Alert tone="amber" className="mb-6" title={tr("Access restricted")}>{tr("You don't have permission to open that page. Ask your organization admin for access.")}</Alert>}

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label={tr("Total certificates")} value={formatNumber(stats.total)} icon={FileBadge} hint={tr("{0} drafts · {1} issued", stats.drafts, stats.issued)} />
        <StatCard label={tr("Active certificates")} value={formatNumber(stats.active)} icon={CircleCheck} tone="green" hint={tr("{0} expiring in 30 days", expiringSoon)} />
        <StatCard label={tr("Expired / Revoked")} value={`${formatNumber(stats.expired)} / ${formatNumber(stats.revoked)}`} icon={Ban} tone="red" hint={tr("{0} replaced", stats.replaced)} />
        <StatCard label={tr("Total verifications")} value={formatNumber(verifications.allTime)} icon={ShieldCheck} tone="violet" hint={tr("{0} in the last 30 days", verif.reduce((a, b) => a + b.count, 0))} />
      </div>

      <div className="mt-6 grid gap-6 xl:grid-cols-3">
        <div className="card xl:col-span-2">
          <div className="card-header">
            <div>
              <h2 className="card-title">{tr("Verification activity")}</h2>
              <p className="text-xs text-slate-500">{tr("Last 30 days")}</p>
            </div>
            <Link href="/app/analytics" className="text-sm font-medium text-brand-600 hover:text-brand-700">{tr("View analytics →")}</Link>
          </div>
          <div className="card-body">
            <TrendChart data={verif} name="Verifications" />
          </div>
        </div>
        <div className="card">
          <div className="card-header">
            <h2 className="card-title">{tr("Certificate status")}</h2>
          </div>
          <div className="card-body">
            <DonutChart
              height={170}
              colors={["#10b981", "#f59e0b", "#ef4444", "#8b5cf6", "#64748b", "#f97316"]}
              data={[
                { name: "valid", value: stats.active },
                { name: "expired", value: stats.expired },
                { name: "revoked", value: stats.revoked },
                { name: "replaced", value: stats.replaced },
                { name: "draft", value: stats.drafts },
                { name: "suspended", value: stats.suspended },
              ].filter((d) => d.value > 0)}
            />
          </div>
        </div>
      </div>

      <div className="mt-6 grid gap-6 xl:grid-cols-3">
        <div className="card xl:col-span-2">
          <div className="card-header">
            <div>
              <h2 className="card-title">{tr("Certificates issued")}</h2>
              <p className="text-xs text-slate-500">{tr("Last 12 months · {0} this month", formatNumber(stats.thisMonth))}</p>
            </div>
          </div>
          <div className="card-body">
            <BarsChart data={issuance} name="Issued" height={230} />
          </div>
        </div>
        <div className="card">
          <div className="card-header">
            <h2 className="card-title">{tr("Plan usage")}</h2>
            <Badge tone="blue">{plan.name}</Badge>
          </div>
          <div className="card-body space-y-4">
            <div>
              <div className="flex justify-between text-sm">
                <span className="text-slate-600">{tr("Certificates this month")}</span>
                <span className="font-medium">
                  {formatNumber(used)} / {certLimit < 0 ? "∞" : formatNumber(certLimit)}
                </span>
              </div>
              <div className="mt-2 h-2 overflow-hidden rounded-full bg-slate-100">
                <div className="h-full rounded-full bg-brand-600" style={{ width: `${certLimit < 0 ? 4 : Math.min(100, (used / certLimit) * 100)}%` }} />
              </div>
            </div>
            <div className="rounded-lg bg-slate-50 p-3 text-xs text-slate-600">
              <p className="mb-1 font-semibold text-slate-800">{tr("Most verified")}</p>
              <ul className="space-y-1.5">
                {top.map((c) => (
                  <li key={c.id} className="flex items-center justify-between gap-2">
                    <Link href={`/app/certificates/${c.id}`} className="truncate hover:text-brand-700">{c.recipientName} · {c.title}</Link>
                    <span className="font-semibold text-slate-800">{c.verificationCount}</span>
                  </li>
                ))}
              </ul>
            </div>
            {hasPermission(user, "billing.manage") && (
              <Link href="/app/settings/billing" className="btn-secondary w-full">{tr("Manage plan")}</Link>
            )}
          </div>
        </div>
      </div>

      <div className="mt-6 grid gap-6 xl:grid-cols-2">
        <div className="card overflow-hidden">
          <div className="card-header">
            <h2 className="card-title">{tr("Recent certificates")}</h2>
            <Link href="/app/certificates" className="text-sm font-medium text-brand-600">{tr("View all →")}</Link>
          </div>
          <table className="table">
            <tbody>
              {recent.map((c) => (
                <tr key={c.id}>
                  <td>
                    <Link href={`/app/certificates/${c.id}`} className="font-medium text-slate-900 hover:text-brand-700">{c.recipientName}</Link>
                    <p className="mono text-xs text-slate-500">{c.certificateNumber}</p>
                  </td>
                  <td className="hidden max-w-[200px] truncate sm:table-cell">{c.title}</td>
                  <td><StatusBadge status={effectiveStatus(c)} /></td>
                  <td className="text-right text-xs text-slate-500">{formatDate(c.issuedAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="card overflow-hidden">
          <div className="card-header">
            <h2 className="card-title">{tr("Recent verification activity")}</h2>
            <Activity className="h-4 w-4 text-slate-400" />
          </div>
          <table className="table">
            <tbody>
              {recentLogs.map((l) => (
                <tr key={l.id}>
                  <td>
                    <span className="mono text-slate-800">{l.certificateNumber}</span>
                    <p className="text-xs text-slate-500 capitalize">{l.method === "qr" ? tr("QR scan") : tr(l.method)} · {tr(l.device)} · {l.country}</p>
                  </td>
                  <td><Badge tone={RESULT_TONE[l.result]}>{l.result.replace("_", " ")}</Badge></td>
                  <td className="text-right text-xs text-slate-500">
                    <Clock className="mr-1 inline h-3 w-3" />
                    {tr.message(timeAgo(l.verifiedAt))}
                  </td>
                </tr>
              ))}
              {!recentLogs.length && (
                <tr><td className="py-10 text-center text-slate-500"><Hourglass className="mx-auto mb-2 h-5 w-5" />{tr("No verifications yet")}</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
