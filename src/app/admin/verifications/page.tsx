import { getTr } from "@/lib/i18n/server";
import { ShieldAlert } from "lucide-react";
import { locationName } from "@/lib/services/countries";
import { AnalyticsView } from "@/components/AnalyticsView";
import { Alert, Badge, PageHeader } from "@/components/ui";
import { requireSuperAdmin } from "@/lib/auth/session";
import { getDb } from "@/lib/db/store";
import { recentVerifications, suspiciousActivity, verificationStats } from "@/lib/db/logs";
import { formatDateTime, timeAgo } from "@/lib/utils";

export async function generateMetadata() {
  return { title: (await getTr())("Verification monitoring") };
}

const TONE = { valid: "green", expired: "amber", revoked: "red", replaced: "violet", suspended: "amber", invalid: "red", not_found: "red" } as const;

export default async function AdminVerifications({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const tr = await getTr();
  const sp = await searchParams;
  await requireSuperAdmin();
  const db = await getDb();
  const days = [7, 30, 90, 365].includes(Number(sp.days)) ? Number(sp.days) : 30;
  const since = new Date(Date.now() - days * 86400000);
  const [stats, suspicious, latest] = await Promise.all([verificationStats(null, since), suspiciousActivity(db.settings.notFoundThreshold), recentVerifications(null, 30)]);
  const orgName = new Map(db.organizations.map((o) => [o.id, o.name]));
  return (
    <div>
      <PageHeader title={tr("Verification monitoring")} description={tr("Platform-wide verification volume and anomaly detection (e.g. certificate ID enumeration).")} />
      {suspicious.length > 0 && (
        <div className="card mb-6 overflow-hidden border-red-200">
          <div className="card-header bg-red-50"><h2 className="card-title flex items-center gap-2 text-red-800"><ShieldAlert className="h-4 w-4" />{" "}{tr("Unusual activity (last 72h)")}</h2><span className="text-xs text-red-700">{tr("Threshold: {0} failed lookups", db.settings.notFoundThreshold)}</span></div>
          <table className="table">
            <thead><tr><th>{tr("IP (anonymized)")}</th><th>{tr("Country")}</th><th>{tr("User agent")}</th><th className="text-right">{tr("Lookups")}</th><th className="text-right">{tr("Not found")}</th><th>{tr("Last seen")}</th><th>{tr("Assessment")}</th></tr></thead>
            <tbody>
              {suspicious.map((s) => (
                <tr key={s.ip}>
                  <td className="mono text-xs">{s.ip}</td>
                  <td>{locationName(db, s.country)}</td>
                  <td className="max-w-[260px] truncate text-xs">{s.ua}</td>
                  <td className="text-right">{s.total}</td>
                  <td className="text-right font-semibold text-red-700">{s.notFound}</td>
                  <td className="text-xs">{tr.message(timeAgo(s.last))}</td>
                  <td><Badge tone="red">{s.notFound / Math.max(1, s.total) > 0.8 ? tr("Likely enumeration") : tr("High volume")}</Badge></td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="border-t border-slate-100 px-5 py-3 text-xs text-slate-500">{tr("Requests from these sources are automatically throttled once they exceed {0} failed lookups in 10 minutes.", db.settings.notFoundThreshold * 2)}</p>
        </div>
      )}
      {!suspicious.length && <Alert tone="green" className="mb-6">{tr("No unusual verification activity detected.")}</Alert>}
      <AnalyticsView stats={stats} certificates={db.certificates} days={days} basePath="/admin/verifications" advanced countryNames={Object.fromEntries(db.countries.map((c) => [c.code, c.name]))} />
      <div className="card mt-6 overflow-hidden">
        <div className="card-header"><h2 className="card-title">{tr("Live verification log")}</h2></div>
        <table className="table">
          <thead><tr><th>{tr("Time")}</th><th>{tr("Certificate")}</th><th>{tr("Organization")}</th><th>{tr("Method")}</th><th>{tr("Result")}</th><th>{tr("Device")}</th><th>{tr("IP / country")}</th></tr></thead>
          <tbody>
            {latest.map((l) => (
              <tr key={l.id}>
                <td className="text-xs whitespace-nowrap">{formatDateTime(l.verifiedAt)}</td>
                <td className="mono text-xs">{l.certificateNumber}</td>
                <td className="text-sm">{l.organizationId ? orgName.get(l.organizationId) : "—"}</td>
                <td className="text-xs uppercase">{l.method}</td>
                <td><Badge tone={TONE[l.result]}>{l.result.replace("_", " ")}</Badge></td>
                <td className="text-xs capitalize">{tr(l.device)}</td>
                <td className="mono text-xs">{l.ipAddress} · {locationName(db, l.country)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
