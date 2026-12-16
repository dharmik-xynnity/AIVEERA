import { useTr } from "#tr";
import Link from "next/link";
import { Activity, CircleCheck, Lock, SearchX, ShieldCheck } from "lucide-react";
import { BarsChart, DonutChart, TrendChart } from "@/components/charts";
import { StatCard } from "@/components/ui";
import type { VerificationStats } from "@/lib/db/logs";
import type { Certificate } from "@/lib/types";
import { dailySeries, monthlySeries } from "@/lib/services/analytics";
import { formatNumber } from "@/lib/utils";

export function AnalyticsView({ stats, certificates, days, basePath, advanced, countryNames = {} }: {
  stats: VerificationStats;
  certificates: Certificate[];
  days: number;
  basePath: string;
  advanced: boolean;
  /** ISO code → country name, for the location chart */
  countryNames?: Record<string, string>;
}) {
  const tr = useTr();
  const countryLabel = (code: string) => { const c = String(code ?? "").toUpperCase(); return !c || c === "UNKNOWN" || c === "XX" ? "Unknown" : countryNames[c] ?? c; };
  const byId = new Map(certificates.map((c) => [c.id, c]));
  const top = stats.top.map((t) => ({ cert: byId.get(t.certificateId), n: t.count }));
  const hours = stats.byHour.map((count, h) => ({ label: `${String(h).padStart(2, "0")}h`, count }));
  const methodLabel = (m: string) => ({ qr: "QR scan", url: "Verification URL", id: "Certificate ID", api: "API", pdf: "PDF upload" })[m] ?? m;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap gap-2">
        {[7, 30, 90, 365].map((d) => (
          <Link key={d} href={`${basePath}?days=${d}`} className={`badge px-3 py-1 ${d === days ? "bg-slate-900 text-white ring-slate-900" : "bg-white text-slate-600 ring-slate-200"}`}>
            {tr("Last {0}", d === 365 ? tr("12 months") : tr("{0} days", d))}
          </Link>
        ))}
      </div>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label={tr("Total verifications")} value={formatNumber(stats.total)} icon={Activity} hint={tr("{0} all-time", formatNumber(stats.allTime))} />
        <StatCard label={tr("Certificates verified")} value={formatNumber(stats.uniqueCertificates)} icon={ShieldCheck} tone="violet" hint={tr("Unique certificates")} />
        <StatCard label={tr("Valid results")} value={`${stats.total ? Math.round((stats.valid / stats.total) * 100) : 0}%`} icon={CircleCheck} tone="green" hint={tr("{0} valid checks", formatNumber(stats.valid))} />
        <StatCard label={tr("Failed lookups")} value={formatNumber(stats.notFound)} icon={SearchX} tone="red" hint={tr("IDs that were not found")} />
      </div>
      <div className="grid gap-6 xl:grid-cols-3">
        <div className="card xl:col-span-2">
          <div className="card-header"><h2 className="card-title">{tr("Daily verifications")}</h2></div>
          <div className="card-body"><TrendChart data={dailySeries(stats.byDay, Math.min(days, 120))} name="Verifications" /></div>
        </div>
        <div className="card">
          <div className="card-header"><h2 className="card-title">{tr("Verification source")}</h2></div>
          <div className="card-body"><DonutChart height={170} data={stats.byMethod.map((x) => ({ name: methodLabel(x.name), value: x.value }))} /></div>
        </div>
      </div>
      <div className="grid gap-6 xl:grid-cols-3">
        <div className="card">
          <div className="card-header"><h2 className="card-title">{tr("Results")}</h2></div>
          <div className="card-body"><DonutChart height={170} colors={["#10b981", "#f59e0b", "#ef4444", "#8b5cf6", "#64748b", "#f97316", "#dc2626"]} data={stats.byResult} /></div>
        </div>
        <div className="card relative">
          <div className="card-header"><h2 className="card-title">{tr("Device type")}</h2></div>
          <div className={`card-body ${!advanced ? "pointer-events-none blur-sm select-none" : ""}`}><DonutChart height={170} data={stats.byDevice} /></div>
          {!advanced && <UpsellOverlay />}
        </div>
        <div className="card relative">
          <div className="card-header"><h2 className="card-title">{tr("Approximate location")}</h2></div>
          <div className={`card-body ${!advanced ? "pointer-events-none blur-sm select-none" : ""}`}><BarsChart horizontal data={stats.byCountry.slice(0, 8).map((c) => ({ label: countryLabel(c.name), count: c.value }))} height={200} name="Verifications" color="#06b6d4" /></div>
          {!advanced && <UpsellOverlay />}
        </div>
      </div>
      <div className="grid gap-6 xl:grid-cols-2">
        <div className="card">
          <div className="card-header"><h2 className="card-title">{tr("Monthly verifications")}</h2></div>
          <div className="card-body"><BarsChart data={monthlySeries(stats.byMonth, 12)} height={220} name="Verifications" color="#8b5cf6" /></div>
        </div>
        <div className="card">
          <div className="card-header"><h2 className="card-title">{tr("Time of day (UTC)")}</h2></div>
          <div className="card-body"><BarsChart data={hours} height={220} name="Verifications" color="#0ea5e9" /></div>
        </div>
      </div>
      <div className="card overflow-hidden">
        <div className="card-header"><h2 className="card-title">{tr("Most verified certificates")}</h2></div>
        <table className="table">
          <thead><tr><th>{tr("Certificate")}</th><th>{tr("Recipient")}</th><th>{tr("Title")}</th><th className="text-right">{tr("Verifications")}</th></tr></thead>
          <tbody>
            {top.map(({ cert, n }) => cert && (
              <tr key={cert.id}>
                <td className="mono text-xs">{cert.certificateNumber}</td>
                <td className="font-medium">{cert.recipientName}</td>
                <td className="text-sm">{cert.title}</td>
                <td className="text-right font-semibold">{n}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-slate-500">{tr("Privacy: IP addresses are anonymized (last octet removed) before storage; location is approximate (country-level) and derived from edge headers.")}</p>
    </div>
  );
}

function UpsellOverlay() {
  const tr = useTr();
  return (
    <div className="absolute inset-0 top-12 flex flex-col items-center justify-center gap-2 text-center">
      <Lock className="h-5 w-5 text-slate-500" />
      <p className="text-sm font-medium text-slate-700">{tr("Advanced analytics")}</p>
      <Link href="/app/settings/billing" className="btn-primary btn-sm">{tr("Upgrade to Business")}</Link>
    </div>
  );
}
