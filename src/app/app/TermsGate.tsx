"use client";

import { useTr } from "#tr";
import { useActionState, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { FileText, LogOut, Sparkles } from "lucide-react";
import { FormMessage, SubmitButton, type ActionState } from "@/components/ui/client";
import { LegalContent } from "@/components/LegalContent";
import { formatDate } from "@/lib/utils";
import { acceptTermsAction } from "./terms-actions";

export interface TermsGateDocument {
  id: string;
  version: string;
  title: string;
  content: string;
  changeSummary: string;
  publishedAt: string | null;
}

/**
 * Blocking acceptance window for the Terms & Conditions: on the first sign-in after registration without the checkbox
 * (invited users, accounts created before terms existed) and whenever a new version that asks for acceptance is
 * published. It cannot be dismissed: the user accepts, or signs out. A centered dialog on larger screens, a bottom
 * drawer on phones.
 */
export function TermsGate({ document: doc, isUpdate, logoutAction }: { document: TermsGateDocument; isUpdate: boolean; logoutAction: () => Promise<void> }) {
  const tr = useTr();
  const router = useRouter();
  const [state, action] = useActionState<ActionState, FormData>(acceptTermsAction.bind(null, doc.id), null);
  const [agree, setAgree] = useState(false);
  const [readToEnd, setReadToEnd] = useState(false);
  const scroller = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (state?.ok || state?.error) router.refresh();
  }, [state, router]);

  // short documents fit without scrolling: count them as read
  useEffect(() => {
    const el = scroller.current;
    if (el && el.scrollHeight <= el.clientHeight + 8) setReadToEnd(true);
  }, [doc.id]);

  // keep the page behind from scrolling while the window is open (released as soon as the terms are accepted)
  const open = !state?.ok;
  useEffect(() => {
    if (!open) return;
    const previous = window.document.body.style.overflow;
    window.document.body.style.overflow = "hidden";
    return () => {
      window.document.body.style.overflow = previous;
    };
  }, [open]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-[60] flex items-end justify-center bg-slate-900/60 backdrop-blur-sm sm:items-center sm:p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="terms-gate-title"
        className="flex max-h-[92vh] w-full flex-col overflow-hidden rounded-t-2xl bg-white shadow-2xl sm:max-h-[88vh] sm:max-w-2xl sm:rounded-2xl"
      >
        <div className="mx-auto mt-2 h-1.5 w-10 rounded-full bg-slate-200 sm:hidden" aria-hidden />
        <div className="flex items-start gap-3 border-b border-slate-100 px-5 py-4 sm:px-6">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-brand-50 text-brand-600">
            {isUpdate ? <Sparkles className="h-5 w-5" /> : <FileText className="h-5 w-5" />}
          </span>
          <div className="min-w-0">
            <h2 id="terms-gate-title" className="text-base font-semibold text-slate-900 sm:text-lg">
              {isUpdate ? tr("We've updated our {0}", doc.title) : tr("Please review our {0}", doc.title)}
            </h2>
            <p className="mt-0.5 text-[13px] text-slate-500">
              {tr("Version {0}", doc.version)}
              {doc.publishedAt ? ` · ${tr("Effective {0}", formatDate(doc.publishedAt))}` : ""}
              {" · "}
              {isUpdate ? tr("Accept the new version to keep using AIVEERA.") : tr("Accept to continue to your workspace.")}
            </p>
          </div>
        </div>

        {isUpdate && doc.changeSummary && (
          <div className="border-b border-brand-100 bg-brand-50/60 px-5 py-3 text-[13px] text-brand-950 sm:px-6">
            <p className="font-semibold">{tr("What changed")}</p>
            <p className="mt-0.5 whitespace-pre-line">{doc.changeSummary}</p>
          </div>
        )}

        <div
          ref={scroller}
          onScroll={(e) => {
            const el = e.currentTarget;
            if (el.scrollTop + el.clientHeight >= el.scrollHeight - 24) setReadToEnd(true);
          }}
          className="min-h-[160px] flex-1 overflow-y-auto px-5 py-5 sm:px-6"
          tabIndex={0}
          aria-label={doc.title}
        >
          <LegalContent content={doc.content} />
        </div>

        <form action={action} className="space-y-3 border-t border-slate-100 bg-slate-50/70 px-5 py-4 sm:px-6">
          {!readToEnd && <p className="text-xs text-slate-500">{tr("Scroll to the end of the document to continue.")}</p>}
          <label className={`flex items-start gap-2.5 text-sm ${readToEnd ? "text-slate-700" : "text-slate-400"}`}>
            <input type="checkbox" name="agree" checked={agree} disabled={!readToEnd} onChange={(e) => setAgree(e.target.checked)} className="mt-0.5 rounded border-slate-300" />
            <span>
              {tr("I have read and agree to the {0} (version {1}).", doc.title, doc.version)}{" "}
              <a href="/terms" target="_blank" rel="noreferrer" className="font-medium text-brand-600 hover:text-brand-700">{tr("Open in a new tab")}</a>
            </span>
          </label>
          <FormMessage state={state} />
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:items-center sm:justify-between">
            <button type="submit" formAction={logoutAction} formNoValidate className="btn-ghost justify-center text-slate-600">
              <LogOut className="h-4 w-4" />{tr("Decline and sign out")}
            </button>
            <SubmitButton className="btn-primary justify-center px-5" disabled={!agree} pendingText={tr("Saving…")}>{tr("Accept and continue")}</SubmitButton>
          </div>
        </form>
      </div>
    </div>
  );
}
