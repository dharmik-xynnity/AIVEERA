"use client";

import { useTr } from "#tr";
import Link from "next/link";
import { useRef, useState, useTransition } from "react";
import { CircleCheck, CircleHelp, CircleX, Loader2, MessageCircleQuestion, ScanText, Send, Sparkles } from "lucide-react";
import { askVerificationAssistantAction, checkDocumentAction, type DocumentCheck } from "@/lib/ai/actions";
import { prepareUpload } from "@/lib/certificate/prepare-upload";
import { cn } from "@/lib/utils";
import { AiError, AiNote } from "./AiKit";

const STATUS_TONE: Record<string, string> = {
  valid: "bg-emerald-100 text-emerald-800", expired: "bg-amber-100 text-amber-800", revoked: "bg-red-100 text-red-800",
  replaced: "bg-violet-100 text-violet-800", suspended: "bg-amber-100 text-amber-800", invalid: "bg-red-100 text-red-800",
};

/** Reads a photographed/scanned certificate (or a PDF page) with AI and compares it with the official record. */
export function DocumentAiCheck({ file, onDone }: { file: File; onDone?: () => void }) {
  const tr = useTr();
  const [result, setResult] = useState<DocumentCheck | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const run = () => start(async () => {
    setError(null);
    try {
      const prepared = await prepareUpload(file);
      const r = await checkDocumentAction({ image: prepared.dataUrl });
      if (r.ok) setResult(r.data);
      else setError(r.error);
    } catch (e) {
      setError((e as Error).message);
    }
    onDone?.();
  });

  if (!result) {
    return (
      <div className="space-y-2">
        <button type="button" onClick={run} disabled={pending} className="inline-flex items-center gap-2 rounded-lg border border-violet-200 bg-violet-50 px-3 py-2 text-sm font-medium text-violet-800 hover:bg-violet-100 disabled:opacity-60">
          {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : <ScanText className="h-4 w-4" />} {pending ? tr("Reading the document…") : tr("Read the document with AI and compare it with the official record")}
        </button>
        <AiError message={tr.message(error)} onClose={() => setError(null)} />
      </div>
    );
  }

  const mismatches = result.fields.filter((f) => f.match === "mismatch").length;
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4 text-sm">
      <p className="flex items-center gap-1.5 text-xs font-semibold text-violet-800"><Sparkles className="h-3.5 w-3.5" />{" "}{tr("Document read with AI")}</p>
      {!result.isCertificate ? (<p className="mt-2 text-slate-700">{tr("This doesn't look like a certificate. Try a clearer photo of the whole certificate.")}</p>) : !result.certificateNumber ? (<p className="mt-2 text-slate-700">{tr("No certificate ID could be read. Enter the ID printed on the certificate instead, or try a sharper image.")}</p>) : !result.found ? (<p className="mt-2 font-medium text-red-700">{tr("The ID read from the document, {0}, does not exist in the verification system. Treat this document as unverified.", <span className="mono">{result.certificateNumber}</span>)}</p>) : (<>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <span className="mono text-slate-800">{result.certificateNumber}</span>
            {result.status && <span className={cn("rounded-full px-2 py-0.5 text-[11px] font-semibold uppercase", STATUS_TONE[result.status] ?? "bg-slate-100 text-slate-700")}>{result.status}</span>}
            <span className={cn("text-xs font-medium", mismatches ? "text-red-700" : "text-emerald-700")}>
              {mismatches ? tr("{0} detail{1} differ from the official record", mismatches, mismatches === 1 ? "" : "s") : tr("Printed details match the official record")}
            </span>
          </div>
          <table className="mt-3 w-full text-xs">
            <thead><tr className="text-left text-slate-500"><th className="py-1 font-medium">{tr("Detail")}</th><th className="py-1 font-medium">{tr("On the document")}</th><th className="py-1 font-medium">{tr("Official record")}</th><th /></tr></thead>
            <tbody className="divide-y divide-slate-100">
              {result.fields.map((f) => (
                <tr key={f.label}>
                  <td className="py-1.5 pr-2 text-slate-500">{tr(f.label)}</td>
                  <td className="py-1.5 pr-2 text-slate-800">{f.printed ?? "—"}</td>
                  <td className="py-1.5 pr-2 text-slate-800">{f.official ?? "—"}</td>
                  <td className="py-1.5">{f.match === "match" ? <CircleCheck className="h-4 w-4 text-emerald-600" /> : f.match === "mismatch" ? <CircleX className="h-4 w-4 text-red-600" /> : <CircleHelp className="h-4 w-4 text-slate-300" />}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <Link href={`/verify/${result.certificateNumber}?s=pdf`} className="mt-3 inline-block text-sm font-semibold text-brand-700 underline">{tr("Open the full verification for {0} →", result.certificateNumber)}</Link>
        </>)}
      {result.observations.length > 0 && (<div className="mt-3 rounded-lg bg-amber-50 p-2.5 text-xs text-amber-900">
          <p className="font-semibold">{tr("Things noticed on the image")}</p>
          <ul className="mt-1 list-disc pl-5">{result.observations.map((o, i) => <li key={i}>{o}</li>)}</ul>
        </div>)}
      <div className="mt-3"><AiNote>{tr("AI reading can make mistakes. The official verification result is always the authority.")}</AiNote></div>
    </div>
  );
}

// ============================================================================================ verification assistant
const STARTERS = ["Is this certificate valid?", "What does this status mean?", "How do I add this to LinkedIn?", "How can I report a concern?"];

export function VerificationAssistant({ certificateNumber, brand }: { certificateNumber: string; brand?: string }) {
  const tr = useTr();
  const [open, setOpen] = useState(false);
  const [question, setQuestion] = useState("");
  const [history, setHistory] = useState<{ question: string; answer: string }[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const end = useRef<HTMLDivElement>(null);
  const ask = (q: string) => {
    const text = q.trim();
    if (text.length < 2 || pending) return;
    setError(null);
    start(async () => {
      const r = await askVerificationAssistantAction({ certificateNumber, question: text, history });
      if (!r.ok) return setError(r.error);
      setHistory((h) => [...h, { question: text, answer: r.data.answer }]);
      setQuestion("");
      setTimeout(() => end.current?.scrollIntoView({ behavior: "smooth", block: "nearest" }), 50);
    });
  };
  return (
    <div className="card mt-6 overflow-hidden">
      <button type="button" onClick={() => setOpen((o) => !o)} className="flex w-full items-center gap-3 px-6 py-4 text-left hover:bg-slate-50" aria-expanded={open}>
        <span className="flex h-9 w-9 items-center justify-center rounded-full text-white" style={{ background: brand ?? "#1d4ed8" }}><MessageCircleQuestion className="h-5 w-5" /></span>
        <span className="flex-1">
          <span className="block text-sm font-semibold text-slate-900">{tr("Questions about this certificate?")}</span>
          <span className="block text-xs text-slate-500">{tr("Ask the verification assistant — what the status means, how to share it, and more.")}</span>
        </span>
        <span className="text-xs font-medium text-brand-700">{open ? tr("Close") : tr("Ask")}</span>
      </button>
      {open && (<div className="space-y-3 border-t border-slate-100 px-6 py-4">
          {history.length === 0 && (<div className="flex flex-wrap gap-1.5">
              {STARTERS.map((s) => <button key={s} type="button" disabled={pending} onClick={() => ask(s)} className="rounded-full border border-slate-200 px-2.5 py-1 text-xs text-slate-600 hover:border-brand-300 hover:text-brand-700 disabled:opacity-50">{tr(s)}</button>)}
            </div>)}
          {history.map((h, i) => (
            <div key={i} className="space-y-1.5">
              <p className="ml-auto w-fit max-w-[85%] rounded-xl rounded-tr-sm bg-slate-100 px-3 py-2 text-sm text-slate-800">{h.question}</p>
              <p className="w-fit max-w-[90%] rounded-xl rounded-tl-sm border border-slate-200 px-3 py-2 text-sm text-slate-800">{h.answer}</p>
            </div>
          ))}
          {pending && <p className="flex items-center gap-2 text-xs text-slate-500"><Loader2 className="h-3.5 w-3.5 animate-spin" />{" "}{tr("Thinking…")}</p>}
          <AiError message={tr.message(error)} onClose={() => setError(null)} />
          <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); ask(question); }}>
            <input value={question} onChange={(e) => setQuestion(e.target.value)} maxLength={400} disabled={pending} className="input" placeholder={tr("Type your question…")} aria-label={tr("Your question")} />
            <button type="submit" className="btn-primary shrink-0" disabled={pending || question.trim().length < 2}><Send className="h-4 w-4" /></button>
          </form>
          <div ref={end}><AiNote>{tr("AI assistant. The verification result above is the official status.")}</AiNote></div>
        </div>)}
    </div>
  );
}
