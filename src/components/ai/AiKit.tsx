"use client";

import { useTr } from "#tr";
import { useEffect, useRef, useState, useTransition } from "react";
import { AlertCircle, Check, Loader2, RefreshCw, Sparkles, X } from "lucide-react";
import { writeCertificateTextAction, type WritingContext } from "@/lib/ai/actions";
import { cn } from "@/lib/utils";

/** Small "✦ label" button used to start an AI action. */
export function AiButton({ children, onClick, pending, disabled, className, title }: {
  children: React.ReactNode;
  onClick: () => void;
  pending?: boolean;
  disabled?: boolean;
  className?: string;
  title?: string;
}) {
  return (
    <button type="button" onClick={onClick} disabled={pending || disabled} title={title}
      className={cn("inline-flex items-center gap-1.5 rounded-md border border-violet-200 bg-violet-50 px-2.5 py-1 text-xs font-medium text-violet-700 transition hover:border-violet-300 hover:bg-violet-100 disabled:opacity-60", className)}>
      {pending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
      {children}
    </button>
  );
}

export function AiError({ message, onClose }: { message: string | null; onClose?: () => void }) {
  const tr = useTr();
  if (!message) return null;
  return (
    <div className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700" role="alert">
      <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" /><span className="flex-1">{tr.message(message)}</span>
      {onClose && <button type="button" onClick={onClose} aria-label={tr("Dismiss")}><X className="h-3.5 w-3.5" /></button>}
    </div>
  );
}

/** Renders a model answer: paragraphs, and lines starting with "- " as a list. */
export function AiText({ text, className }: { text: string; className?: string }) {
  const blocks = text.split(/\n{2,}/);
  return (
    <div className={cn("space-y-2 text-sm leading-relaxed text-slate-700", className)}>
      {blocks.map((b, i) => {
        const lines = b.split("\n");
        if (lines.every((l) => /^\s*[-•*]\s+/.test(l))) {
          return <ul key={i} className="list-disc space-y-1 pl-5">{lines.map((l, j) => <li key={j}>{l.replace(/^\s*[-•*]\s+/, "")}</li>)}</ul>;
        }
        return <p key={i} className="whitespace-pre-line">{b}</p>;
      })}
    </div>
  );
}

/** Footnote shown under AI output. */
export function AiNote({ children = "AI-generated — review before using." }: { children?: React.ReactNode }) {
  return <p className="flex items-center gap-1 text-[11px] text-slate-400"><Sparkles className="h-3 w-3" />{children}</p>;
}

const QUICK: Record<"title" | "description", string[]> = {
  title: ["Write it", "More formal", "Shorter", "More inspiring"],
  description: ["Write it", "More formal", "Shorter", "Friendlier", "Mention the duration and grade"],
};

/**
 * "Write with AI" for certificate title and description fields. The suggestion is only applied when the user clicks "Use this".
 * Sends the certificate context (title, course, type …) — never the recipient's name or email.
 */
export function AiWriteButton({ field, value, context, onApply }: {
  field: "title" | "description";
  value: string;
  context: WritingContext;
  onApply: (text: string) => void;
}) {
  const tr = useTr();
  const [open, setOpen] = useState(false);
  const [instruction, setInstruction] = useState("");
  const [suggestion, setSuggestion] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [lastInstruction, setLastInstruction] = useState("Write it");
  const [pending, start] = useTransition();
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);

  const run = (text: string) => {
    const ask = text.trim() || "Write it";
    setLastInstruction(ask);
    setError(null);
    start(async () => {
      const r = await writeCertificateTextAction({ field, instruction: ask, current: value, context });
      if (r.ok) setSuggestion(r.data.text);
      else setError(r.error);
    });
  };

  return (
    <div className="relative inline-block" ref={box}>
      <button type="button" onClick={() => setOpen((o) => !o)} className="inline-flex items-center gap-1 text-xs font-medium text-violet-700 hover:text-violet-900">
        <Sparkles className="h-3.5 w-3.5" />{" "}{tr("Write with AI")}
      </button>
      {open && (
        <div className="absolute right-0 z-30 mt-1.5 w-[min(380px,85vw)] rounded-xl border border-slate-200 bg-white p-3 shadow-xl">
          <p className="text-xs font-semibold text-slate-900">{field === "title" ? tr("Certificate title") : tr("Description")}</p>
          <div className="mt-2 flex flex-wrap gap-1">
            {QUICK[field].map((q) => (
              <button key={q} type="button" disabled={pending} onClick={() => run(q)}
                className="rounded-full border border-slate-200 px-2 py-0.5 text-[11px] text-slate-600 hover:border-violet-300 hover:text-violet-700 disabled:opacity-50">{q}</button>
            ))}
          </div>
          <div className="mt-2 flex gap-1.5">
            <input value={instruction} onChange={(e) => setInstruction(e.target.value)} maxLength={300} disabled={pending}
              onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); run(instruction); } }}
              className="input py-1.5 text-xs" placeholder={tr("Or describe what you want…")} />
            <button type="button" className="btn-secondary btn-sm shrink-0" disabled={pending} onClick={() => run(instruction)}>
              {pending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
            </button>
          </div>
          {error && <div className="mt-2"><AiError message={tr.message(error)} /></div>}
          {suggestion && !pending && (
            <div className="mt-2 rounded-lg border border-violet-100 bg-violet-50/60 p-2.5">
              <p className="text-sm text-slate-800">{suggestion}</p>
              <div className="mt-2 flex items-center gap-1.5">
                <button type="button" className="btn-primary btn-sm" onClick={() => { onApply(suggestion); setOpen(false); setSuggestion(null); }}><Check className="h-3.5 w-3.5" />{" "}{tr("Use this")}</button>
                <button type="button" className="btn-secondary btn-sm" onClick={() => run(lastInstruction)}><RefreshCw className="h-3.5 w-3.5" />{" "}{tr("Try again")}</button>
              </div>
            </div>
          )}
          <div className="mt-2"><AiNote>{tr("Uses the certificate details only — never the recipient's name or email.")}</AiNote></div>
        </div>
      )}
    </div>
  );
}
