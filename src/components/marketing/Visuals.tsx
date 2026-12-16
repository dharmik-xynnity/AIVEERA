import { Award, BadgeCheck, Check, CheckCircle2, Download, FileSpreadsheet, Fingerprint, Link2, Loader2, QrCode, ShieldCheck, Type, Image as ImageIcon, PenLine } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * Illustrations of the product for the marketing pages, drawn with markup and design-system tokens (no screenshots
 * to keep up to date). Decorative: hidden from assistive technology, sample values only.
 */

function Frame({ children, className, title }: { children: React.ReactNode; className?: string; title?: string }) {
  return (
    <div aria-hidden className={cn("overflow-hidden rounded-xl border border-line bg-white text-left shadow-[0_24px_60px_-24px_rgba(8,21,52,0.35)]", className)}>
      <div className="flex h-9 items-center gap-1.5 border-b border-line bg-slate-50 px-3">
        <span className="h-2.5 w-2.5 rounded-full bg-slate-300" />
        <span className="h-2.5 w-2.5 rounded-full bg-slate-300" />
        <span className="h-2.5 w-2.5 rounded-full bg-slate-300" />
        {title && <span className="ml-3 truncate rounded-md bg-white px-2 py-0.5 text-[10.5px] text-slate-400 ring-1 ring-line">{title}</span>}
      </div>
      {children}
    </div>
  );
}

/** The console dashboard: KPI tiles, verification chart, recent certificates. */
export function ConsoleVisual({ className }: { className?: string }) {
  const bars = [32, 44, 38, 56, 48, 64, 58, 72, 66, 84, 76, 92];
  const rows = [
    ["Priya Sharma", "Data Analytics", "Valid"],
    ["Daniel Okafor", "Cloud Fundamentals", "Valid"],
    ["Mei Lin", "Project Management", "Scheduled"],
  ];
  return (
    <Frame className={className} title="app.aiveera.io/dashboard">
      <div className="flex">
        <div className="hidden w-32 shrink-0 space-y-1.5 bg-ink p-3 sm:block">
          <div className="mb-3 h-3 w-16 rounded bg-white/20" />
          {[1, 0, 0, 0, 0, 0].map((active, i) => (
            <div key={i} className={cn("h-5 rounded", active ? "bg-white/15" : "bg-white/[0.04]")} />
          ))}
        </div>
        <div className="min-w-0 flex-1 space-y-3 p-4">
          <div className="grid grid-cols-3 gap-2">
            {[["Issued", "12,480"], ["Verifications", "48.2k"], ["Active", "11,906"]].map(([l, v]) => (
              <div key={l} className="rounded-lg border border-line p-2.5">
                <p className="text-[10px] text-slate-500">{l}</p>
                <p className="mt-0.5 text-sm font-semibold text-slate-900 tabular-nums">{v}</p>
              </div>
            ))}
          </div>
          <div className="rounded-lg border border-line p-3">
            <p className="text-[10px] font-medium text-slate-500">Verifications · last 12 weeks</p>
            <div className="mt-2 flex h-20 items-end gap-1.5">
              {bars.map((h, i) => (
                <div key={i} className="flex-1 rounded-t bg-gradient-to-t from-brand-600 to-brand-400" style={{ height: `${h}%`, opacity: 0.55 + i * 0.035 }} />
              ))}
            </div>
          </div>
          <div className="divide-y divide-slate-100 rounded-lg border border-line">
            {rows.map(([n, c, s]) => (
              <div key={n} className="flex items-center gap-2 px-3 py-2 text-[11px]">
                <span className="flex h-5 w-5 items-center justify-center rounded-full bg-brand-50 text-[9px] font-semibold text-brand-700">{n.split(" ").map((p) => p[0]).join("")}</span>
                <span className="font-medium text-slate-800">{n}</span>
                <span className="hidden truncate text-slate-400 sm:inline">{c}</span>
                <span className={cn("ml-auto rounded px-1.5 py-0.5 text-[10px] font-medium ring-1 ring-inset", s === "Valid" ? "bg-emerald-50 text-emerald-700 ring-emerald-600/15" : "bg-brand-50 text-brand-700 ring-brand-600/15")}>{s}</span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </Frame>
  );
}

/** The public verification result: status, integrity checks, issuer. */
export function VerificationVisual({ className }: { className?: string }) {
  const checks = [
    [Fingerprint, "Fingerprint matches the issued record"],
    [ShieldCheck, "Platform signature valid"],
    [BadgeCheck, "Issuer identity verified"],
    [CheckCircle2, "Not revoked, not expired"],
  ] as const;
  return (
    <Frame className={className} title="aiveera.io/verify/CERT-2026-8F7A91C4">
      <div className="p-5">
        <div className="flex items-center gap-3 rounded-lg bg-emerald-50 px-4 py-3 ring-1 ring-emerald-600/15">
          <span className="flex h-9 w-9 items-center justify-center rounded-full bg-emerald-600 text-white"><Check className="h-5 w-5" /></span>
          <div>
            <p className="text-sm font-semibold text-emerald-900">Valid certificate</p>
            <p className="text-[11px] text-emerald-800/80">Verified just now · CERT-2026-8F7A91C4</p>
          </div>
        </div>
        <div className="mt-4 grid grid-cols-[1fr_auto] gap-4">
          <div className="space-y-1 text-[11px]">
            <p className="text-slate-500">Awarded to</p>
            <p className="text-sm font-semibold text-slate-900">Priya Sharma</p>
            <p className="pt-1 text-slate-500">Achievement</p>
            <p className="font-medium text-slate-800">Advanced Data Analytics</p>
            <p className="pt-1 text-slate-500">Issued by</p>
            <p className="flex items-center gap-1 font-medium text-slate-800">ABC Training Institute <BadgeCheck className="h-3.5 w-3.5 text-brand-600" /></p>
          </div>
          <div className="flex h-20 w-20 items-center justify-center rounded-lg border border-line bg-slate-50"><QrCode className="h-12 w-12 text-slate-700" /></div>
        </div>
        <ul className="mt-4 space-y-1.5 border-t border-line pt-4">
          {checks.map(([Icon, label]) => (
            <li key={label} className="flex items-center gap-2 text-[11.5px] text-slate-600">
              <Icon className="h-3.5 w-3.5 text-emerald-600" />{label}
            </li>
          ))}
        </ul>
      </div>
    </Frame>
  );
}

/** The template designer: canvas with a certificate and a tool rail. */
export function DesignVisual({ className }: { className?: string }) {
  return (
    <Frame className={className} title="Template designer">
      <div className="flex">
        <div className="flex w-11 shrink-0 flex-col items-center gap-3 border-r border-line bg-slate-50 py-3 text-slate-400">
          <Type className="h-4 w-4 text-brand-600" /><ImageIcon className="h-4 w-4" /><QrCode className="h-4 w-4" /><PenLine className="h-4 w-4" />
        </div>
        <div className="flex-1 bg-slate-100/70 p-5">
          <div className="relative mx-auto aspect-[1.414] max-w-sm rounded-sm bg-white p-1.5 shadow-md">
            <div className="flex h-full flex-col items-center justify-center rounded-sm border-2 border-double border-amber-500/60 px-6 text-center">
              <Award className="h-6 w-6 text-amber-500" />
              <p className="mt-1.5 font-serif text-[13px] font-semibold tracking-wide text-slate-800 uppercase">Certificate of Completion</p>
              <p className="mt-1 text-[8px] text-slate-400">This certifies that</p>
              <p className="mt-0.5 rounded px-1 font-serif text-base text-brand-800 italic outline-1 outline-dashed outline-brand-400">{"{{recipient}}"}</p>
              <p className="mt-1 text-[8px] text-slate-400">has completed Advanced Data Analytics</p>
              <div className="mt-3 flex w-full items-end justify-between px-2">
                <div className="h-px w-14 bg-slate-300" />
                <QrCode className="h-6 w-6 text-slate-600" />
                <div className="h-px w-14 bg-slate-300" />
              </div>
            </div>
          </div>
        </div>
      </div>
    </Frame>
  );
}

/** Bulk issuance in progress. */
export function BulkVisual({ className }: { className?: string }) {
  const rows = [["aisha@acme.com", "done"], ["marco@acme.com", "done"], ["kenji@acme.com", "done"], ["sofia@acme.com", "run"], ["liam@acme.com", "wait"]];
  return (
    <Frame className={className} title="Bulk issuance · batch-2026-12">
      <div className="space-y-3 p-4">
        <div className="flex items-center gap-3 rounded-lg border border-line p-3">
          <span className="mk-icon h-8 w-8"><FileSpreadsheet className="h-4 w-4" /></span>
          <div className="min-w-0 flex-1">
            <p className="text-[11.5px] font-medium text-slate-800">graduates-december.xlsx</p>
            <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-slate-100"><div className="h-full w-[72%] rounded-full bg-brand-600" /></div>
          </div>
          <span className="text-[11px] font-semibold text-slate-700 tabular-nums">1,812 / 2,500</span>
        </div>
        <div className="divide-y divide-slate-100 rounded-lg border border-line text-[11px]">
          {rows.map(([email, s]) => (
            <div key={email} className="flex items-center gap-2 px-3 py-1.5">
              {s === "done" ? <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" /> : s === "run" ? <Loader2 className="h-3.5 w-3.5 text-brand-600" /> : <span className="h-3.5 w-3.5 rounded-full border border-slate-300" />}
              <span className="text-slate-700">{email}</span>
              <span className="ml-auto text-slate-400">{s === "done" ? "Issued & emailed" : s === "run" ? "Issuing…" : "Queued"}</span>
            </div>
          ))}
        </div>
      </div>
    </Frame>
  );
}

/** What a recipient gets: link, PDF, badge, LinkedIn. */
export function ShareVisual({ className }: { className?: string }) {
  return (
    <Frame className={className} title="Your certificate is ready">
      <div className="space-y-3 p-5">
        <div className="flex items-center gap-3">
          <span className="flex h-12 w-12 items-center justify-center rounded-lg bg-gradient-to-br from-amber-400 to-amber-600 text-white shadow-sm"><Award className="h-6 w-6" /></span>
          <div>
            <p className="text-sm font-semibold text-slate-900">Advanced Data Analytics</p>
            <p className="text-[11px] text-slate-500">ABC Training Institute · Dec 2026</p>
          </div>
        </div>
        <div className="grid grid-cols-2 gap-2">
          {[[Link2, "Copy verification link"], [Download, "Download signed PDF"], [BadgeCheck, "Open Badge 3.0"], [ShieldCheck, "Add to LinkedIn"]].map(([I, l]) => {
            const Icon = I as typeof Link2;
            return (
              <div key={l as string} className="flex items-center gap-2 rounded-lg border border-line px-2.5 py-2 text-[11px] font-medium text-slate-700">
                <Icon className="h-3.5 w-3.5 text-brand-600" />{l as string}
              </div>
            );
          })}
        </div>
      </div>
    </Frame>
  );
}

/** Verification analytics by method and audit trail. */
export function AnalyticsVisual({ className }: { className?: string }) {
  const methods = [["QR scan", 46], ["Link", 31], ["Certificate ID", 15], ["API", 8]] as const;
  const audit = [["certificate.issued", "Sarah M.", "2m"], ["certificate.verified", "Public · QR", "5m"], ["certificate.revoked", "Admin", "1h"]];
  return (
    <Frame className={className} title="Analytics & audit">
      <div className="grid gap-3 p-4 sm:grid-cols-2">
        <div className="rounded-lg border border-line p-3">
          <p className="text-[10px] font-medium text-slate-500">Verification method</p>
          <div className="mt-2 space-y-2">
            {methods.map(([l, v]) => (
              <div key={l}>
                <div className="flex justify-between text-[10.5px]"><span className="text-slate-600">{l}</span><span className="font-medium text-slate-800 tabular-nums">{v}%</span></div>
                <div className="mt-0.5 h-1.5 rounded-full bg-slate-100"><div className="h-full rounded-full bg-brand-500" style={{ width: `${v}%` }} /></div>
              </div>
            ))}
          </div>
        </div>
        <div className="rounded-lg border border-line p-3">
          <p className="text-[10px] font-medium text-slate-500">Audit trail</p>
          <ul className="mt-2 space-y-2">
            {audit.map(([a, who, t]) => (
              <li key={a} className="text-[10.5px]">
                <p className="font-mono text-slate-800">{a}</p>
                <p className="text-slate-400">{who} · {t} ago</p>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </Frame>
  );
}
