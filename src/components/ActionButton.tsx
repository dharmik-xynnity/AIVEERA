"use client";

import { useTr } from "#tr";
import { useState, useTransition } from "react";
import { Loader2 } from "lucide-react";
import type { ActionState } from "@/components/ui/client";
import { confirmDialog, promptDialog } from "@/components/ui/dialogs";

/** Calls a (bound) server action, optionally asking for confirmation or a text input (e.g. a reason). */
export function ActionButton({ action, children, className = "btn-secondary btn-sm", confirmText, promptText, promptDefault, title }: {
  title?: string;
  action: (input: string) => Promise<ActionState | void>;
  children: React.ReactNode;
  className?: string;
  confirmText?: string;
  promptText?: string;
  promptDefault?: string;
}) {
  const tr = useTr();
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  return (
    <span className="relative inline-flex flex-col items-end">
      <button
        type="button"
        className={className}
        title={title}
        aria-label={title}
        disabled={pending}
        onClick={async () => {
          let input = "";
          if (promptText) {
            const v = await promptDialog({ title: tr.message(promptText), initial: promptDefault });
            if (v === null) return;
            input = v;
          } else if (confirmText && !(await confirmDialog({ title: tr.message(confirmText), danger: /delete|remove|revoke|suspend|reject/i.test(confirmText) }))) return;
          start(async () => {
            const r = await action(input);
            if (r && (r.error || r.message)) {
              setMsg({ ok: !r.error, text: r.error ?? r.message! });
              setTimeout(() => setMsg(null), 3500);
            }
          });
        }}
      >
        {pending && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
        {children}
      </button>
      {msg && <span className={`absolute top-full right-0 z-10 mt-1 rounded-md px-2 py-1 text-xs whitespace-nowrap shadow-lg ${msg.ok ? "bg-slate-900 text-white" : "bg-red-600 text-white"}`}>{tr.message(msg.text)}</span>}
    </span>
  );
}
