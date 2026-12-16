"use client";

import { useTr } from "#tr";
import { useActionState, useRef, useState } from "react";
import { Eye, PencilLine } from "lucide-react";
import { FormMessage, SubmitButton, type ActionState } from "@/components/ui/client";
import { LegalContent } from "@/components/LegalContent";
import { confirmDialog } from "@/components/ui/dialogs";
import { cn } from "@/lib/utils";
import { saveLegalDraftAction } from "./actions";

export interface LegalEditorValues {
  kind: "terms" | "privacy";
  version: string;
  title: string;
  content: string;
  changeSummary: string;
  requiresAcceptance: boolean;
}

/** Draft editor: Markdown on the left (or tab on small screens), live preview of what users will see. */
export function LegalEditor({ id, initial }: { id: string | null; initial: LegalEditorValues }) {
  const tr = useTr();
  const [state, action] = useActionState<ActionState, FormData>(saveLegalDraftAction.bind(null, id), null);
  const [v, setV] = useState(initial);
  const [tab, setTab] = useState<"write" | "preview">("write");
  const fe = state?.fieldErrors ?? {};
  const err = (k: string) => (fe[k] ? <p className="mt-1 text-xs text-red-600">{tr.message(fe[k]!)}</p> : null);
  const set = (k: keyof LegalEditorValues) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
    setV((p) => ({ ...p, [k]: e.target.type === "checkbox" ? (e.target as HTMLInputElement).checked : e.target.value }));
  const isTerms = v.kind === "terms";
  const confirmed = useRef(false);
  // publishing changes what every visitor reads (and may ask every user to accept again), so it asks first
  const onSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    const submitter = (e.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null;
    if (submitter?.value !== "publish" || confirmed.current) {
      confirmed.current = false;
      return;
    }
    e.preventDefault();
    const form = e.currentTarget;
    const ok = await confirmDialog({
      title: tr("Publish version {0}?", v.version || "?"),
      message: isTerms && v.requiresAcceptance
        ? tr("It replaces the current version on the public page, and every organization user will be asked to accept it before continuing.")
        : tr("It replaces the current version on the public page."),
      confirmLabel: tr("Publish"),
    });
    if (!ok) return;
    confirmed.current = true;
    form.requestSubmit(submitter);
  };

  return (
    <form action={action} onSubmit={onSubmit} className="space-y-5">
      <input type="hidden" name="kind" value={v.kind} />
      <div className="card space-y-4 p-5">
        <div className="grid gap-4 sm:grid-cols-[160px_1fr]">
          <div>
            <label className="label" htmlFor="legal-version">{tr("Version")}</label>
            <input id="legal-version" className="input" name="version" value={v.version} onChange={set("version")} placeholder="2.0" required />
            {err("version")}
          </div>
          <div>
            <label className="label" htmlFor="legal-title">{tr("Title")}</label>
            <input id="legal-title" className="input" name="title" value={v.title} onChange={set("title")} required />
            {err("title")}
          </div>
        </div>
        <div>
          <label className="label" htmlFor="legal-summary">{tr("What changed")} <span className="font-normal text-slate-400">({tr("optional")})</span></label>
          <textarea id="legal-summary" className="input min-h-[70px]" name="changeSummary" value={v.changeSummary} onChange={set("changeSummary")} placeholder={tr("A short summary shown to users above the document, e.g. “We added a section on AI features.”")} />
          {err("changeSummary")}
        </div>
        {isTerms && (
          <label className="flex items-start gap-2.5 rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm">
            <input type="checkbox" name="requiresAcceptance" checked={v.requiresAcceptance} onChange={set("requiresAcceptance")} className="mt-0.5 rounded border-slate-300" />
            <span>
              <span className="block font-medium text-slate-900">{tr("Ask every user to accept this version")}</span>
              <span className="text-slate-500">{tr("When published, users who have not accepted it see the acceptance window the next time they open the console. Untick for a small correction (typo, formatting) that should not ask everyone again.")}</span>
            </span>
          </label>
        )}
        {!isTerms && <input type="hidden" name="requiresAcceptance" value="" />}
      </div>

      <div className="card overflow-hidden">
        <div className="flex items-center justify-between border-b border-slate-100 px-4 py-2.5">
          <p className="text-sm font-semibold text-slate-900">{tr("Document")}</p>
          <div className="flex rounded-lg bg-slate-100 p-0.5 text-xs font-medium lg:hidden">
            {(["write", "preview"] as const).map((t) => (
              <button key={t} type="button" onClick={() => setTab(t)} className={cn("flex items-center gap-1 rounded-md px-2.5 py-1", tab === t ? "bg-white text-slate-900 shadow-sm" : "text-slate-500")}>
                {t === "write" ? <PencilLine className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                {t === "write" ? tr("Write") : tr("Preview")}
              </button>
            ))}
          </div>
        </div>
        <div className="grid lg:grid-cols-2">
          <div className={cn("border-slate-100 p-4 lg:block lg:border-r", tab === "write" ? "block" : "hidden")}>
            <textarea
              className="input min-h-[520px] font-mono text-[13px] leading-relaxed"
              name="content"
              value={v.content}
              onChange={set("content")}
              aria-label={tr("Document text")}
              required
            />
            <p className="mt-2 text-xs text-slate-500">{tr("Formatting: # Heading, ## Section, - bullet, 1. numbered item, **bold**. Leave an empty line between paragraphs.")}</p>
            {err("content")}
          </div>
          <div className={cn("max-h-[600px] overflow-y-auto p-6 lg:block", tab === "preview" ? "block" : "hidden")}>
            {v.content.trim() ? <LegalContent content={v.content} /> : <p className="text-sm text-slate-400">{tr("The preview appears here.")}</p>}
          </div>
        </div>
      </div>

      <FormMessage state={state} />
      <div className="flex flex-wrap items-center justify-end gap-2">
        <SubmitButton className="btn-secondary" name="intent" value="draft" pendingText={tr("Saving…")}>{tr("Save draft")}</SubmitButton>
        <SubmitButton className="btn-primary" name="intent" value="publish" pendingText={tr("Publishing…")}>{tr("Save & publish")}</SubmitButton>
      </div>
      {isTerms && v.requiresAcceptance && (
        <p className="text-right text-xs text-slate-500">{tr("Publishing asks every organization user to accept this version before continuing.")}</p>
      )}
    </form>
  );
}
