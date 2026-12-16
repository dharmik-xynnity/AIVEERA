"use client";

import { useTr } from "#tr";
import { useState, useTransition } from "react";
import { CircleAlert, CircleCheck, Loader2, MessageSquareText, Send, ShieldQuestion, Sparkles, TriangleAlert } from "lucide-react";
import {
  askDataAction, explainAuditEventAction, reviewOrganizationAction, summarizeAuditAction, triageFraudReportAction, writeEmailTemplateAction,
  type AuditExplanation, type FraudTriage, type OrgReview,
} from "@/lib/ai/actions";
import { cn } from "@/lib/utils";
import { AiButton, AiError, AiNote, AiText } from "./AiKit";

const CRED_TONE = { low: "bg-slate-100 text-slate-700", medium: "bg-amber-100 text-amber-800", high: "bg-red-100 text-red-800" } as const;

// ============================================================================================ fraud triage
export function FraudTriagePanel({ reportId }: { reportId: string }) {
  const tr = useTr();
  const [result, setResult] = useState<FraudTriage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const run = () => start(async () => {
    setError(null);
    const r = await triageFraudReportAction(reportId);
    if (r.ok) setResult(r.data);
    else setError(r.error);
  });
  return (
    <div className="mt-3">
      {!result && <AiButton onClick={run} pending={pending}>{pending ? tr("Analyzing…") : tr("Analyze with AI")}</AiButton>}
      <AiError message={tr.message(error)} onClose={() => setError(null)} />
      {result && (<div className="rounded-lg border border-violet-100 bg-violet-50/40 p-3 text-sm">
          <div className="flex flex-wrap items-center gap-2">
            <span className="flex items-center gap-1.5 text-xs font-semibold text-violet-800"><Sparkles className="h-3.5 w-3.5" />{" "}{tr("AI triage")}</span>
            <span className={cn("rounded-full px-2 py-0.5 text-[11px] font-semibold", CRED_TONE[result.credibility])}>{tr("Credibility: {0}", result.credibility)}</span>
            <button className="ml-auto text-[11px] text-slate-500 hover:text-slate-800" onClick={run} disabled={pending}>{pending ? tr("Re-analyzing…") : tr("Re-analyze")}</button>
          </div>
          <p className="mt-2 text-slate-800">{result.summary}</p>
          {result.signals.length > 0 && <ul className="mt-2 list-disc space-y-0.5 pl-5 text-xs text-slate-700">{result.signals.map((s, i) => <li key={i}>{s}</li>)}</ul>}
          {result.recommendedAction && <p className="mt-2 text-xs text-slate-700"><b>{tr("Suggested next step:")}</b> {result.recommendedAction}</p>}
          {result.relatedReportIds.length > 0 && <p className="mt-1 text-xs text-slate-500">{tr("Related reports:")}{" "}{result.relatedReportIds.map((id) => <code key={id} className="mono mr-1">{id}</code>)}</p>}
          <div className="mt-2"><AiNote>{tr("AI assessment to help triage — the decision is yours.")}</AiNote></div>
        </div>)}
    </div>
  );
}

// ============================================================================================ organization review
const CHECK_ICON = {
  ok: <CircleCheck className="h-4 w-4 text-emerald-600" />,
  warning: <TriangleAlert className="h-4 w-4 text-amber-600" />,
  concern: <CircleAlert className="h-4 w-4 text-red-600" />,
};
const REC_LABEL = { approve: "Looks fine to approve", request_more_info: "Ask for more information", reject: "Consider rejecting" } as const;

export function OrgReviewPanel({ orgId }: { orgId: string }) {
  const tr = useTr();
  const [result, setResult] = useState<OrgReview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const run = () => start(async () => {
    setError(null);
    const r = await reviewOrganizationAction(orgId);
    if (r.ok) setResult(r.data);
    else setError(r.error);
  });
  return (
    <div className="card mb-6">
      <div className="card-header">
        <div>
          <h2 className="card-title flex items-center gap-2"><ShieldQuestion className="h-4 w-4 text-violet-600" />{" "}{tr("AI approval review")}</h2>
          <p className="text-xs text-slate-500">{tr("Checks the profile for consistency (website, email domain, registration details). The decision stays with you.")}</p>
        </div>
        <AiButton onClick={run} pending={pending}>{result ? tr("Review again") : tr("Review profile")}</AiButton>
      </div>
      {(error || result) && (<div className="card-body space-y-3">
          <AiError message={tr.message(error)} onClose={() => setError(null)} />
          {result && (<>
              <div className="flex flex-wrap items-center gap-2">
                <span className={cn("rounded-full px-2.5 py-0.5 text-xs font-semibold",
                  result.recommendation === "approve" ? "bg-emerald-100 text-emerald-800" : result.recommendation === "reject" ? "bg-red-100 text-red-800" : "bg-amber-100 text-amber-800")}>
                  {tr(REC_LABEL[result.recommendation])}
                </span>
                {result.reason && <span className="text-xs text-slate-600">{result.reason}</span>}
              </div>
              <p className="text-sm text-slate-800">{result.summary}</p>
              <ul className="divide-y divide-slate-100 rounded-lg border border-slate-100">
                {result.checks.map((c, i) => (
                  <li key={i} className="flex items-start gap-2.5 px-3 py-2 text-sm">
                    <span className="mt-0.5 shrink-0">{tr(CHECK_ICON[c.status])}</span>
                    <span><span className="font-medium text-slate-900">{tr(c.label)}</span>{c.note && <span className="text-slate-600"> — {c.note}</span>}</span>
                  </li>
                ))}
              </ul>
              <AiNote>{tr("AI review of the information provided — it cannot browse the web. Verify anything important yourself.")}</AiNote>
            </>)}
        </div>)}
    </div>
  );
}

// ============================================================================================ audit
export function AuditSummaryPanel({ scope, sp }: { scope: "org" | "admin"; sp: Record<string, string> }) {
  const tr = useTr();
  const [result, setResult] = useState<(AuditExplanation & { count: number }) | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const filtered = Object.keys(sp).some((k) => !["page", "event", "view", "all"].includes(k));
  const run = () => start(async () => {
    setError(null);
    const r = await summarizeAuditAction(scope, sp);
    if (r.ok) setResult(r.data);
    else setError(r.error);
  });
  return (
    <div className="mb-4">
      {!result && (<div className="flex flex-wrap items-center gap-2">
          <AiButton onClick={run} pending={pending}>{pending ? tr("Summarizing…") : filtered ? tr("Summarize these events") : tr("Summarize the last 7 days")}</AiButton>
          <span className="text-xs text-slate-500">{tr("A plain-English digest for security reviews.")}</span>
        </div>)}
      <AiError message={tr.message(error)} onClose={() => setError(null)} />
      {result && (<div className="card border-violet-100">
          <div className="card-header">
            <h2 className="card-title flex items-center gap-2"><Sparkles className="h-4 w-4 text-violet-600" />{" "}{tr("Activity summary · {0} events", result.count.toLocaleString("en-US"))}</h2>
            <div className="flex gap-2">
              <button className="btn-secondary btn-sm" onClick={run} disabled={pending}>{pending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}{" "}{tr("Refresh")}</button>
              <button className="btn-secondary btn-sm" onClick={() => setResult(null)}>{tr("Close")}</button>
            </div>
          </div>
          <div className="card-body grid gap-4 lg:grid-cols-3">
            <div className="lg:col-span-3"><AiText text={result.summary} /></div>
            {result.highlights.length > 0 && (<div className="lg:col-span-2">
                <p className="eyebrow mb-1">{tr("Main activity")}</p>
                <ul className="list-disc space-y-1 pl-5 text-sm text-slate-700">{result.highlights.map((h, i) => <li key={i}>{h}</li>)}</ul>
              </div>)}
            {result.attention.length > 0 && (<div className="rounded-lg bg-amber-50 p-3">
                <p className="eyebrow mb-1 text-amber-800">{tr("Worth a look")}</p>
                <ul className="list-disc space-y-1 pl-5 text-sm text-amber-900">{result.attention.map((h, i) => <li key={i}>{h}</li>)}</ul>
              </div>)}
            <div className="lg:col-span-3"><AiNote>{tr("Generated from the audit records shown; check the events for details.")}</AiNote></div>
          </div>
        </div>)}
    </div>
  );
}

export function AuditExplainButton({ eventId, scope }: { eventId: string; scope: "org" | "admin" }) {
  const tr = useTr();
  const [text, setText] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  return (
    <section className="border-b border-line px-5 py-3">
      {!text && (<AiButton pending={pending} onClick={() => start(async () => {
          setError(null);
          const r = await explainAuditEventAction(eventId, scope);
          if (r.ok) setText(r.data.summary);
          else setError(r.error);
        })}>{pending ? tr("Explaining…") : tr("Explain in plain English")}</AiButton>)}
      <AiError message={tr.message(error)} onClose={() => setError(null)} />
      {text && (<div className="rounded-lg border border-violet-100 bg-violet-50/50 p-3">
          <p className="mb-1 flex items-center gap-1.5 text-xs font-semibold text-violet-800"><Sparkles className="h-3.5 w-3.5" />{" "}{tr("In plain English")}</p>
          <p className="text-sm text-slate-800">{text}</p>
        </div>)}
    </section>
  );
}

// ============================================================================================ email templates
const TONES = ["Improve it", "More friendly", "More formal", "Shorter", "Clearer call to action"];

/** Fills the subject/body fields of an email template form with an AI draft; saving stays manual. */
export function EmailAiWriter({ templateKey, formId }: { templateKey: string; formId: string }) {
  const tr = useTr();
  const [variant, setVariant] = useState<"A" | "B">("A");
  const [instruction, setInstruction] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const field = (name: string) => (document.getElementById(formId) as HTMLFormElement | null)?.elements.namedItem(name) as HTMLInputElement | HTMLTextAreaElement | null;
  const run = (ask: string) => start(async () => {
    setError(null);
    setMessage(null);
    const subject = field(variant === "A" ? "subject" : "subjectB")?.value ?? "";
    const body = field(variant === "A" ? "body" : "bodyB")?.value ?? "";
    const r = await writeEmailTemplateAction({ key: templateKey, variant, instruction: ask || "Improve it", subject, body });
    if (!r.ok) return setError(r.error);
    const s = field(variant === "A" ? "subject" : "subjectB");
    const b = field(variant === "A" ? "body" : "bodyB");
    if (s) s.value = r.data.subject;
    if (b) b.value = r.data.body;
    setMessage(tr("Draft written into {0} version. Review it, then save.{1}", variant === "A" ? tr("the main") : tr("the alternate"), r.data.dropped.length ? tr(" Removed unknown fields: {0}.", r.data.dropped.join(", ")) : ""));
  });
  return (
    <div className="space-y-2 rounded-lg border border-violet-100 bg-violet-50/40 p-2.5">
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="flex items-center gap-1 text-xs font-semibold text-violet-800"><Sparkles className="h-3.5 w-3.5" />{" "}{tr("Write with AI")}</span>
        <select value={variant} onChange={(e) => setVariant(e.target.value as "A" | "B")} className="input w-auto py-1 text-xs" aria-label={tr("Version to write")}>
          <option value="A">{tr("Main version")}</option>
          <option value="B">{tr("Alternate (A/B test)")}</option>
        </select>
        {TONES.map((t) => (
          <button key={t} type="button" disabled={pending} onClick={() => run(t)} className="rounded-full border border-slate-200 bg-white px-2 py-0.5 text-[11px] text-slate-600 hover:border-violet-300 hover:text-violet-700 disabled:opacity-50">{tr(t)}</button>
        ))}
      </div>
      <div className="flex gap-1.5">
        <input value={instruction} onChange={(e) => setInstruction(e.target.value)} maxLength={400} disabled={pending} className="input py-1.5 text-xs"
          placeholder={tr("Or describe the change, e.g. mention that the certificate can be shared on LinkedIn")}
          onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); run(instruction); } }} />
        <button type="button" className="btn-secondary btn-sm shrink-0" disabled={pending} onClick={() => run(instruction)}>
          {pending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
        </button>
      </div>
      {message && <p className="text-xs text-emerald-700">{tr.message(message)}</p>}
      <AiError message={tr.message(error)} onClose={() => setError(null)} />
    </div>
  );
}

// ============================================================================================ analytics
const EXAMPLES = [
  "How many certificates did we issue in the last 3 months?",
  "Which course has the most verifications?",
  "How many certificates expire in the next 90 days?",
  "Where do most verifications come from?",
];

export function AskDataPanel() {
  const tr = useTr();
  const [question, setQuestion] = useState("");
  const [answers, setAnswers] = useState<{ q: string; answer: string; figures: { label: string; value: string }[] }[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const ask = (q: string) => {
    const text = q.trim();
    if (text.length < 4 || pending) return;
    setError(null);
    start(async () => {
      const r = await askDataAction(text);
      if (!r.ok) return setError(r.error);
      setAnswers((a) => [{ q: text, ...r.data }, ...a].slice(0, 5));
      setQuestion("");
    });
  };
  return (
    <div className="card mb-6">
      <div className="card-header">
        <div>
          <h2 className="card-title flex items-center gap-2"><MessageSquareText className="h-4 w-4 text-violet-600" />{" "}{tr("Ask your data")}</h2>
          <p className="text-xs text-slate-500">{tr("Questions in plain language, answered from your organization's own statistics (no recipient names or emails are used).")}</p>
        </div>
      </div>
      <div className="card-body space-y-3">
        <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); ask(question); }}>
          <input value={question} onChange={(e) => setQuestion(e.target.value)} maxLength={500} className="input" placeholder={tr("e.g. How many certificates did we issue for the Python course last quarter?")} disabled={pending} />
          <button type="submit" className="btn-primary shrink-0" disabled={pending || question.trim().length < 4}>
            {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}{" "}{tr("Ask")}
          </button>
        </form>
        {answers.length === 0 && !pending && (<div className="flex flex-wrap gap-1.5">
            {EXAMPLES.map((e) => <button key={e} type="button" onClick={() => ask(e)} className="rounded-full border border-slate-200 px-2.5 py-1 text-xs text-slate-600 hover:border-violet-300 hover:text-violet-700">{tr(e)}</button>)}
          </div>)}
        <AiError message={tr.message(error)} onClose={() => setError(null)} />
        {answers.map((a, i) => (
          <div key={i} className={cn("rounded-lg border p-3", i === 0 ? "border-violet-100 bg-violet-50/40" : "border-slate-100")}>
            <p className="text-xs font-semibold text-slate-500">{a.q}</p>
            <AiText text={a.answer} className="mt-1" />
            {a.figures.length > 0 && (<div className="mt-2 flex flex-wrap gap-2">
                {a.figures.map((f, j) => (
                  <span key={j} className="rounded-md bg-white px-2.5 py-1 text-xs ring-1 ring-slate-200"><span className="text-slate-500">{tr(f.label)}</span> <b className="text-slate-900 tabular-nums">{f.value}</b></span>
                ))}
              </div>)}
          </div>
        ))}
        {answers.length > 0 && <AiNote>{tr("Answers come from your statistics; check important figures in the charts below.")}</AiNote>}
      </div>
    </div>
  );
}
