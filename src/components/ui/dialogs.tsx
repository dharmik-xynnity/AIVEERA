"use client";

import { useTr } from "#tr";
import { useEffect, useId, useRef, useState } from "react";
import { TriangleAlert } from "lucide-react";
import { cn } from "@/lib/utils";
import { useT } from "@/lib/i18n/client";

/**
 * In-page replacements for window.confirm / window.prompt. Call `await confirmDialog(...)` or `await promptDialog(...)`
 * from any event handler; `DialogHost` (root layout) shows the dialog.
 */
export interface ConfirmOptions {
  title: string;
  message?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  /** red confirm button, for actions that delete or revoke */
  danger?: boolean;
  /** a small table under the message, e.g. a price breakdown (already translated) */
  rows?: { label: string; value: string; strong?: boolean }[];
  /** a note under the table */
  note?: string;
}
interface Request extends ConfirmOptions {
  prompt?: { initial: string };
  resolve: (value: string | null) => void;
}

let open: ((r: Request) => void) | null = null;

function ask(r: Omit<Request, "resolve">): Promise<string | null> {
  // a new task, so the dialog shows even when asked for inside a React transition
  return new Promise((resolve) => setTimeout(() => (open ? open({ ...r, resolve }) : resolve(null))));
}

export async function confirmDialog(options: ConfirmOptions): Promise<boolean> {
  return (await ask(options)) !== null;
}

/** Resolves to the entered text, or null when cancelled. */
export function promptDialog(options: ConfirmOptions & { initial?: string }): Promise<string | null> {
  const { initial = "", ...rest } = options;
  return ask({ ...rest, prompt: { initial } });
}

export function DialogHost() {
  const tr = useTr();
  const t = useT();
  const id = useId();
  const [queue, setQueue] = useState<Request[]>([]);
  const [text, setText] = useState("");
  const panel = useRef<HTMLFormElement>(null);
  const current = queue[0];

  useEffect(() => {
    open = (r) => setQueue((q) => [...q, r]);
    return () => { open = null; };
  }, []);

  useEffect(() => {
    if (!current) return;
    const before = document.activeElement as HTMLElement | null;
    setText(current.prompt?.initial ?? "");
    panel.current?.querySelector<HTMLElement>("[data-autofocus]")?.focus();
    return () => before?.focus?.();
  }, [current]);

  if (!current) return null;
  const close = (value: string | null) => {
    current.resolve(value);
    setQueue((q) => q.slice(1));
  };
  const onKeyDown = (e: React.KeyboardEvent) => {
    e.stopPropagation(); // page shortcuts (editor, sidebar) must not react while the dialog is open
    if (e.key === "Escape") return close(null);
    if (e.key !== "Tab") return;
    const items = [...(panel.current?.querySelectorAll<HTMLElement>("button, input") ?? [])];
    const first = items[0], last = items[items.length - 1];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  };
  return (
    <div className="fixed inset-0 z-[90] flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-sm" onMouseDown={(e) => e.target === e.currentTarget && close(null)} onKeyDown={onKeyDown}>
      <form
        ref={panel}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={`${id}-title`}
        aria-describedby={current.message ? `${id}-message` : undefined}
        className="card w-full max-w-md p-5 shadow-xl"
        onSubmit={(e) => { e.preventDefault(); close(current.prompt ? text : ""); }}
      >
        <div className="flex gap-4">
          <span className={cn("flex h-10 w-10 shrink-0 items-center justify-center rounded-full", current.danger ? "bg-red-50 text-red-600" : "bg-brand-50 text-brand-600")}><TriangleAlert className="h-5 w-5" aria-hidden /></span>
          <div className="min-w-0 flex-1">
            <h2 id={`${id}-title`} className="text-base font-semibold text-slate-900">{current.title}</h2>
            {current.message && <p id={`${id}-message`} className="mt-1 text-sm text-slate-600">{tr.message(current.message)}</p>}
            {current.rows?.length ? (
              <dl className="mt-3 divide-y divide-slate-100 rounded-lg border border-slate-200 text-sm">
                {current.rows.map((r) => (
                  <div key={r.label} className={cn("flex justify-between gap-4 px-3 py-1.5", r.strong && "bg-slate-50 font-semibold text-slate-900")}>
                    <dt className={r.strong ? "" : "text-slate-600"}>{r.label}</dt>
                    <dd className="tabular-nums">{r.value}</dd>
                  </div>
                ))}
              </dl>
            ) : null}
            {current.note && <p className="mt-2 text-xs text-slate-500">{current.note}</p>}
            {current.prompt && <input data-autofocus className="input mt-3" value={text} onChange={(e) => setText(e.target.value)} aria-labelledby={`${id}-title`} />}
          </div>
        </div>
        <div className="mt-5 flex justify-end gap-2">
          <button type="button" data-autofocus={current.prompt ? undefined : ""} className="btn-secondary" onClick={() => close(null)}>{current.cancelLabel ?? t("common.cancel")}</button>
          <button type="submit" className={cn("btn-primary", current.danger && "bg-red-600 hover:bg-red-700")}>{current.confirmLabel ?? t("common.continue")}</button>
        </div>
      </form>
    </div>
  );
}
