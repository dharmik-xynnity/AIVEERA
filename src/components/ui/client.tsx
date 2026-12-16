"use client";

import { useTr } from "#tr";
import { useEffect, useRef, useState } from "react";
import { useFormStatus } from "react-dom";
import { useRouter } from "next/navigation";
import { Check, Copy, Loader2, X } from "lucide-react";
import { cn } from "@/lib/utils";

export type ActionState = {
  ok?: boolean;
  error?: string;
  message?: string;
  fieldErrors?: Record<string, string>;
  data?: Record<string, unknown>;
} | null;

export function SubmitButton({
  children,
  className = "btn-primary",
  pendingText,
  name,
  value,
  disabled,
}: {
  children: React.ReactNode;
  className?: string;
  pendingText?: string;
  name?: string;
  value?: string;
  disabled?: boolean;
}) {
  const { pending } = useFormStatus();
  return (
    <button type="submit" className={className} disabled={pending || disabled} name={name} value={value}>
      {pending && <Loader2 className="h-4 w-4 animate-spin" />}
      {pending && pendingText ? pendingText : children}
    </button>
  );
}

export function FormMessage({ state }: { state: ActionState }) {
  const tr = useTr();
  if (!state) return null;
  if (state.error)
    return <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{tr.message(state.error)}</div>;
  if (state.message)
    return <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">{tr.message(state.message)}</div>;
  return null;
}

export function CopyButton({ value, label, className }: { value: string; label?: string; className?: string }) {
  const tr = useTr();
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      className={cn(label ? "btn-secondary btn-sm" : "rounded-md p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-800", className)}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(value);
        } catch {
          const ta = document.createElement("textarea");
          ta.value = value;
          document.body.appendChild(ta);
          ta.select();
          document.execCommand("copy");
          ta.remove();
        }
        setCopied(true);
        setTimeout(() => setCopied(false), 1600);
      }}
      title={tr("Copy to clipboard")}
    >
      {copied ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
      {label && (copied ? tr("Copied") : label)}
    </button>
  );
}

export function Modal({
  open,
  onClose,
  title,
  description,
  children,
  wide,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  children: React.ReactNode;
  wide?: boolean;
}) {
  const tr = useTr();
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-sm" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={ref} className={cn("card max-h-[90vh] w-full overflow-y-auto shadow-xl", wide ? "max-w-2xl" : "max-w-md")} role="dialog" aria-modal>
        <div className="flex items-start justify-between gap-4 border-b border-slate-100 px-5 py-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900">{title}</h2>
            {description && <p className="mt-0.5 text-sm text-slate-500">{description}</p>}
          </div>
          <button onClick={onClose} className="rounded-md p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700" aria-label={tr("Close")}>
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="p-5">{children}</div>
      </div>
    </div>
  );
}

export function useActionToast(state: ActionState, onOk?: () => void) {
  const last = useRef<ActionState>(null);
  useEffect(() => {
    if (state && state !== last.current) {
      last.current = state;
      if (state.ok) onOk?.();
    }
  }, [state, onOk]);
}

/** "Per page" dropdown for paginated lists: navigates to the href of the chosen option. */
export function PerPageSelect({ value, options, label }: { value: string; options: { value: string; label: string; href: string }[]; label?: string }) {
  const tr = useTr();
  const router = useRouter();
  return (
    <label className="flex items-center gap-1.5 text-xs font-medium text-slate-500">
      {label ?? tr("Per page")}
      <select
        value={value}
        onChange={(e) => {
          const o = options.find((x) => x.value === e.target.value);
          if (o) router.push(o.href);
        }}
        className="input h-7 w-auto py-0 pr-7 pl-2 text-xs"
        aria-label={label ?? tr("Per page")}
      >
        {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
    </label>
  );
}
