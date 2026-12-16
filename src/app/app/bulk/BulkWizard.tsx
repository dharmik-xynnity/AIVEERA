"use client";

import { useTr } from "#tr";
import { useRouter } from "next/navigation";
import { useMemo, useState, useTransition } from "react";
import { ArrowLeft, ArrowRight, CircleAlert, CircleCheck, Download, FileSpreadsheet, Loader2, Rocket, ScanSearch, Sparkles, Upload } from "lucide-react";
import { CertificateSvg } from "@/components/certificate/CertificateSvg";
import { BULK_FIELDS, type BulkFieldKey } from "@/lib/bulk-fields";
import type { TemplateDesign } from "@/lib/types";
import { cn } from "@/lib/utils";
import { bulkStartAction, bulkValidateAction } from "./actions";
import { runDataChecks } from "./data-checks";
import { suggestBulkMappingAction } from "@/lib/ai/actions";
import { AiButton, AiError, AiWriteButton } from "@/components/ai/AiKit";

type Row = Record<string, string>;
type Result = { row: number; valid: boolean; errors: string[]; duplicate: string | null; input: Record<string, unknown> };

const STEPS = ["Upload", "Map fields", "Validate & preview", "Issue"];

export function BulkWizard({ templates, categories, org, defaultsIssuer, canIssue, emailEnabled, ai = { writing: false, mapping: false }, approval = { mode: "off", templateIds: [] } }: {
  templates: { id: string; name: string; type: string; design: TemplateDesign }[];
  categories: { slug: string; name: string }[];
  org: { name: string; logo: string | null };
  defaultsIssuer: string;
  canIssue: boolean;
  /** approval before issuing (AV-75) */
  approval?: { mode: "off" | "all" | "bulk" | "templates"; templateIds: string[] };
  emailEnabled: boolean;
  /** AI features switched on in Admin → AI configuration */
  ai?: { writing: boolean; mapping: boolean };
}) {
  const tr = useTr();
  const router = useRouter();
  const [step, setStep] = useState(0);
  const [file, setFile] = useState<{ name: string; headers: string[]; rows: Row[] } | null>(null);
  const [mapping, setMapping] = useState<Partial<Record<BulkFieldKey, string>>>({});
  const today = new Date().toISOString().slice(0, 10);
  const [defaults, setDefaults] = useState({
    templateId: templates[0]?.id ?? "", type: templates[0]?.type ?? "custom", title: "", description: "",
    issuerName: defaultsIssuer, issuerDesignation: "", issuedAt: today, expiresAt: "" as string | null,
  });
  const [results, setResults] = useState<Result[] | null>(null);
  const [issueBlocked, setIssueBlocked] = useState<string | null>(null);
  const [opts, setOpts] = useState({ issue: canIssue, sendEmail: emailEnabled, skipDuplicates: true, issueLater: false, scheduledFor: "" });
  const timeZone = useMemo(() => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC", []);
  const minSchedule = useMemo(() => {
    const d = new Date(Date.now() + 60_000);
    const pad = (n: number) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }, []);
  const [error, setError] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [pending, start] = useTransition();
  const [mappingPending, startMapping] = useTransition();
  const [aiNotes, setAiNotes] = useState<string[] | null>(null);
  const [aiError, setAiError] = useState<string | null>(null);
  const tpl = templates.find((t) => t.id === defaults.templateId);

  const checks = useMemo(() => (results ? runDataChecks(results) : []), [results]);

  const suggestMapping = () => startMapping(async () => {
    if (!file) return;
    setAiError(null);
    const r = await suggestBulkMappingAction({ headers: file.headers, rows: file.rows.slice(0, 5) });
    if (!r.ok) return setAiError(r.error);
    setMapping(r.data.mapping as Partial<Record<BulkFieldKey, string>>);
    setAiNotes(r.data.notes);
  });

  const summary = useMemo(() => {
    if (!results) return null;
    return {
      valid: results.filter((r) => r.valid && !r.duplicate).length,
      invalid: results.filter((r) => !r.valid).length,
      dup: results.filter((r) => r.valid && r.duplicate).length,
    };
  }, [results]);

  async function upload(f: File) {
    setError(null);
    setUploading(true);
    const fd = new FormData();
    fd.append("file", f);
    try {
      const res = await fetch("/api/bulk/parse", { method: "POST", body: fd });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error ?? "Upload failed");
      setFile({ name: json.fileName, headers: json.headers, rows: json.rows });
      setMapping(json.mapping);
      setStep(1);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setUploading(false);
    }
  }

  const payload = () => ({ rows: file!.rows, mapping, defaults: { ...defaults, expiresAt: defaults.expiresAt || null } });

  const first = results?.find((r) => r.valid)?.input;

  return (
    <div className="space-y-6">
      <ol className="card flex flex-wrap items-center gap-2 p-4">
        {STEPS.map((s, i) => (
          <li key={s} className="flex items-center gap-2">
            <span className={cn("flex h-7 w-7 items-center justify-center rounded-full text-xs font-semibold", i < step ? "bg-emerald-500 text-white" : i === step ? "bg-brand-600 text-white" : "bg-slate-100 text-slate-500")}>
              {i < step ? <CircleCheck className="h-4 w-4" /> : i + 1}
            </span>
            <span className={cn("text-sm font-medium", i === step ? "text-slate-900" : "text-slate-500")}>{tr(s)}</span>
            {i < STEPS.length - 1 && <span className="mx-2 hidden h-px w-10 bg-slate-200 sm:block" />}
          </li>
        ))}
      </ol>

      {error && <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{tr.message(error)}</div>}

      {step === 0 && (<div className="card card-body">
          <label className="flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed border-slate-300 bg-slate-50 px-6 py-16 text-center transition hover:border-brand-400 hover:bg-brand-50/40"
            onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); const f = e.dataTransfer.files[0]; if (f) upload(f); }}>
            {uploading ? <Loader2 className="h-10 w-10 animate-spin text-brand-600" /> : <Upload className="h-10 w-10 text-slate-400" />}
            <p className="mt-4 text-base font-semibold text-slate-900">{tr("Drop a CSV or Excel file here, or click to browse")}</p>
            <p className="mt-1 text-sm text-slate-500">{tr(".csv or .xlsx · up to 5,000 rows · max 5 MB")}</p>
            <input type="file" accept=".csv,.xlsx" className="hidden" onChange={(e) => e.target.files?.[0] && upload(e.target.files[0])} />
          </label>
          <div className="mt-4 flex items-center justify-between text-sm">
            <span className="text-slate-500">{tr("Need a starting point?")}</span>
            <a href="/api/bulk/sample" download className="btn-secondary btn-sm"><Download className="h-3.5 w-3.5" />{" "}{tr("Download sample CSV")}</a>
          </div>
        </div>)}

      {step === 1 && file && (<div className="grid gap-6 xl:grid-cols-2">
          <div className="card">
            <div className="card-header">
              <div><h2 className="card-title">{tr("Field mapping")}</h2><p className="text-xs text-slate-500"><FileSpreadsheet className="mr-1 inline h-3 w-3" />{tr("{0} · {1} rows · {2} columns", file.name, file.rows.length, file.headers.length)}</p></div>
              {ai.mapping && <AiButton onClick={suggestMapping} pending={mappingPending} title={tr("Sends the column headers and a few masked sample values")}>{tr("Suggest mapping")}</AiButton>}
            </div>
            <div className="card-body space-y-3">
              <AiError message={aiError} onClose={() => setAiError(null)} />
              {aiNotes && (<div className="rounded-lg border border-violet-100 bg-violet-50/60 p-3 text-xs text-slate-700">
                  <p className="flex items-center gap-1.5 font-semibold text-violet-800"><Sparkles className="h-3.5 w-3.5" />{" "}{tr("Mapping suggested — check it before validating.")}</p>
                  {aiNotes.length > 0 && <ul className="mt-1 list-disc space-y-0.5 pl-5">{aiNotes.map((n, i) => <li key={i}>{n}</li>)}</ul>}
                </div>)}
              {BULK_FIELDS.map((f) => (
                <div key={f.key} className="grid grid-cols-2 items-center gap-3">
                  <span className="text-sm text-slate-700">{tr(f.label)}{f.required && <span className="text-red-500"> *</span>}</span>
                  <select className="input py-1.5" value={mapping[f.key] ?? ""} onChange={(e) => setMapping({ ...mapping, [f.key]: e.target.value || undefined })}>
                    <option value="">{tr("— Not mapped (use default) —")}</option>
                    {file.headers.map((h) => <option key={h} value={h}>{h}</option>)}
                  </select>
                </div>
              ))}
            </div>
          </div>
          <div className="card">
            <div className="card-header"><h2 className="card-title">{tr("Template & defaults")}</h2></div>
            <div className="card-body grid gap-3 sm:grid-cols-2">
              <div className="sm:col-span-2">
                <label className="label">{tr("Template *")}</label>
                <select className="input" value={defaults.templateId} onChange={(e) => { const t = templates.find((x) => x.id === e.target.value); setDefaults({ ...defaults, templateId: e.target.value, type: t?.type ?? defaults.type }); }}>
                  {templates.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                </select>
              </div>
              <div>
                <label className="label">{tr("Certificate type")}</label>
                <select className="input" value={defaults.type} onChange={(e) => setDefaults({ ...defaults, type: e.target.value })}>
                  {categories.map((c) => <option key={c.slug} value={c.slug}>{tr(c.name)}</option>)}
                </select>
              </div>
              <div><div className="flex items-center justify-between gap-2"><label className="label">{tr("Default title *")}</label>{ai.writing && <AiWriteButton field="title" value={defaults.title} context={{ type: defaults.type, title: defaults.title }} onApply={(text) => setDefaults((d) => ({ ...d, title: text }))} />}</div><input className="input" value={defaults.title} onChange={(e) => setDefaults({ ...defaults, title: e.target.value })} placeholder={tr("Used when no title column")} /></div>
              <div className="sm:col-span-2"><div className="flex items-center justify-between gap-2"><label className="label">{tr("Default description *")}</label>{ai.writing && <AiWriteButton field="description" value={defaults.description} context={{ type: defaults.type, title: defaults.title }} onApply={(text) => setDefaults((d) => ({ ...d, description: text }))} />}</div><input className="input" value={defaults.description} onChange={(e) => setDefaults({ ...defaults, description: e.target.value })} placeholder={tr("Awarded for successfully completing…")} /></div>
              <div><label className="label">{tr("Issuer name *")}</label><input className="input" placeholder={tr("e.g. Sarah Mitchell")} value={defaults.issuerName} onChange={(e) => setDefaults({ ...defaults, issuerName: e.target.value })} /></div>
              <div><label className="label">{tr("Issuer designation")}</label><input className="input" placeholder={tr("e.g. Director of Programs")} value={defaults.issuerDesignation} onChange={(e) => setDefaults({ ...defaults, issuerDesignation: e.target.value })} /></div>
              <div><label className="label">{tr("Default issue date")}</label><input type="date" className="input" value={defaults.issuedAt} onChange={(e) => setDefaults({ ...defaults, issuedAt: e.target.value })} /></div>
              <div><label className="label">{tr("Default expiry")}</label><input type="date" className="input" value={defaults.expiresAt ?? ""} onChange={(e) => setDefaults({ ...defaults, expiresAt: e.target.value })} /></div>
            </div>
          </div>
          <div className="flex justify-between xl:col-span-2">
            <button className="btn-secondary" onClick={() => setStep(0)}><ArrowLeft className="h-4 w-4" />{" "}{tr("Back")}</button>
            <button className="btn-primary" disabled={pending} onClick={() => start(async () => {
              setError(null);
              const r = await bulkValidateAction(payload());
              if ("error" in r && r.error) return setError(r.error);
              if ("results" in r) { setResults(r.results as Result[]); setIssueBlocked(r.issueBlocked ?? null); setStep(2); }
            })}>
              {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : null}{" "}{tr("Validate data")}{" "}<ArrowRight className="h-4 w-4" />
            </button>
          </div>
        </div>)}

      {step === 2 && results && summary && (<div className="space-y-6">
          <div className="grid gap-4 sm:grid-cols-3">
            <div className="card p-4"><p className="text-sm text-slate-500">{tr("Ready to generate")}</p><p className="text-2xl font-semibold text-emerald-600">{summary.valid}</p></div>
            <div className="card p-4"><p className="text-sm text-slate-500">{tr("Possible duplicates")}</p><p className="text-2xl font-semibold text-amber-600">{summary.dup}</p></div>
            <div className="card p-4"><p className="text-sm text-slate-500">{tr("Invalid rows")}</p><p className="text-2xl font-semibold text-red-600">{summary.invalid}</p></div>
          </div>
          {checks.length > 0 && (<div className="card">
              <div className="card-header">
                <div>
                  <h2 className="card-title flex items-center gap-2"><ScanSearch className="h-4 w-4 text-amber-600" />{" "}{tr("Smart data checks · {0} to review", checks.length)}</h2>
                  <p className="text-xs text-slate-500">{tr("Likely mistakes that validation allows. Checked in your browser — no data is sent anywhere. Fix the file and upload again, or continue if they are correct.")}</p>
                </div>
              </div>
              <ul className="max-h-56 divide-y divide-slate-100 overflow-auto">
                {checks.map((c, i) => (
                  <li key={i} className="flex items-start gap-3 px-5 py-2 text-sm">
                    <span className="mt-0.5 shrink-0 rounded bg-amber-50 px-1.5 py-0.5 text-[11px] font-medium text-amber-800">{tr("Row {0}", c.rows.join(" & "))}</span>
                    <span className="text-slate-700">{tr.message(c.message)}</span>
                  </li>
                ))}
              </ul>
            </div>)}
          <div className="grid gap-6 xl:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
            <div className="card overflow-hidden">
              <div className="card-header"><h2 className="card-title">{tr("Row validation")}</h2></div>
              <div className="max-h-[460px] overflow-auto">
                <table className="table">
                  <thead className="sticky top-0"><tr><th>{tr("Row")}</th><th>{tr("Recipient")}</th><th>{tr("Email")}</th><th>{tr("Title")}</th><th>{tr("Status")}</th></tr></thead>
                  <tbody>
                    {results.map((r) => (
                      <tr key={r.row}>
                        <td className="text-xs text-slate-500">{r.row}</td>
                        <td className="font-medium">{String(r.input.recipientName || "—")}</td>
                        <td className="text-xs">{String(r.input.recipientEmail ?? "—")}</td>
                        <td className="max-w-[160px] truncate text-xs">{String(r.input.title)}</td>
                        <td className="text-xs">
                          {!r.valid ? <span className="flex items-start gap-1 text-red-600"><CircleAlert className="mt-0.5 h-3 w-3 shrink-0" />{r.errors.join("; ")}</span> : r.duplicate ? <span className="text-amber-700">{r.duplicate}</span> : <span className="text-emerald-700">{tr("Valid")}</span>}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
            <div className="space-y-4">
              <div className="card overflow-hidden">
                <div className="card-header"><h2 className="card-title">{tr("Preview (first valid row)")}</h2></div>
                <div className="bg-slate-100 p-4">
                  {tpl && first && (<div className="overflow-hidden rounded shadow ring-1 ring-slate-900/5">
                      <CertificateSvg design={tpl.design} data={{
                        certificateNumber: "CERT-2026-PREVIEW0", recipientName: String(first.recipientName), title: String(first.title), description: String(first.description),
                        courseName: (first.courseName as string) ?? null, courseDuration: (first.courseDuration as string) ?? null, grade: (first.grade as string) ?? null,
                        credentialLevel: (first.credentialLevel as string) ?? null, issuedAt: String(first.issuedAt), expiresAt: (first.expiresAt as string) || null,
                        issuerName: String(first.issuerName), issuerDesignation: String(first.issuerDesignation ?? ""), organizationName: org.name, organizationLogo: org.logo,
                        verificationUrl: "https://aiveera.app/verify/CERT-2026-PREVIEW0", watermark: "PREVIEW",
                      }} />
                    </div>)}
                </div>
              </div>
              <div className="card card-body space-y-3 text-sm">
                <label className="flex items-center gap-2"><input type="checkbox" className="rounded border-slate-300" checked={opts.skipDuplicates} onChange={(e) => setOpts({ ...opts, skipDuplicates: e.target.checked })} />{" "}{tr("Skip possible duplicates")}</label>
                <label className={cn("flex items-center gap-2", !canIssue && "text-slate-400")}><input type="checkbox" className="rounded border-slate-300" disabled={!canIssue} checked={opts.issue} onChange={(e) => setOpts({ ...opts, issue: e.target.checked, issueLater: e.target.checked ? opts.issueLater : false })} />{" "}{tr("Issue immediately (otherwise create drafts)")}</label>
                {canIssue && opts.issue && (<div className="ml-6 space-y-1.5">
                    <label className="flex items-center gap-2"><input type="checkbox" className="rounded border-slate-300" checked={opts.issueLater} onChange={(e) => setOpts({ ...opts, issueLater: e.target.checked })} />{" "}{tr("Issue later (schedule for a future date/time)")}</label>
                    {opts.issueLater && (<div className="space-y-1">
                        <input type="datetime-local" className="input max-w-xs" min={minSchedule} value={opts.scheduledFor} onChange={(e) => setOpts({ ...opts, scheduledFor: e.target.value })} />
                        <p className="text-[11px] text-slate-500">{tr("Time zone: {0}. Plan & quota are verified at the scheduled time.", timeZone)}</p>
                      </div>)}
                  </div>)}
                <label className={cn("flex items-center gap-2", (!emailEnabled || !opts.issue) && "text-slate-400")}><input type="checkbox" className="rounded border-slate-300" disabled={!emailEnabled || !opts.issue} checked={opts.sendEmail && opts.issue} onChange={(e) => setOpts({ ...opts, sendEmail: e.target.checked })} />{" "}{tr("Email each recipient their certificate")}</label>
                {opts.issue && (approval.mode === "all" || approval.mode === "bulk" || (approval.mode === "templates" && approval.templateIds.includes(defaults.templateId))) && (
                  <p className="rounded-lg bg-brand-50 p-2 text-xs text-brand-950">{tr("This batch needs approval. Its certificates are issued and emailed only after someone else approves it.")}</p>
                )}
                {opts.issue && issueBlocked && <p className="rounded-lg bg-amber-50 p-2 text-xs text-amber-800">{issueBlocked}</p>}
              </div>
            </div>
          </div>
          <div className="flex justify-between">
            <button className="btn-secondary" onClick={() => setStep(1)}><ArrowLeft className="h-4 w-4" />{" "}{tr("Back to mapping")}</button>
            <button className="btn-primary" disabled={pending || summary.valid + (opts.skipDuplicates ? 0 : summary.dup) === 0 || (opts.issue && !opts.issueLater && Boolean(issueBlocked)) || (opts.issue && opts.issueLater && !opts.scheduledFor)} onClick={() => start(async () => {
              setError(null);
              setStep(3);
              const r = await bulkStartAction({
                ...payload(),
                issue: opts.issue,
                sendEmail: opts.sendEmail,
                skipDuplicates: opts.skipDuplicates,
                scheduledFor: opts.issue && opts.issueLater ? opts.scheduledFor : undefined,
                timeZone: opts.issue && opts.issueLater ? timeZone : undefined,
              });
              if ("error" in r && r.error) { setError(r.error); setStep(2); return; }
              if ("jobId" in r) router.push(`/app/bulk/${r.jobId}`);
            })}>
              {pending ? tr("Starting…") : opts.issue && opts.issueLater ? tr("Schedule batch") : <><Rocket className="h-4 w-4" />{" "}{tr("Generate {0} certificates", summary.valid + (opts.skipDuplicates ? 0 : summary.dup))}</>}
            </button>
          </div>
        </div>)}

      {step === 3 && (<div className="card card-body flex flex-col items-center py-16 text-center">
          <Loader2 className="h-10 w-10 animate-spin text-brand-600" />
          <p className="mt-4 font-semibold">{tr("Queuing bulk job…")}</p>
        </div>)}
    </div>
  );
}
