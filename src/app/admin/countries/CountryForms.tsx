"use client";

import { useTr } from "#tr";
import { useRouter } from "next/navigation";
import { confirmDialog } from "@/components/ui/dialogs";
import { useActionState, useEffect, useState, useTransition } from "react";
import { Check, Eye, EyeOff, Pencil, Plus, Trash2, X } from "lucide-react";
import { FormMessage, SubmitButton, type ActionState } from "@/components/ui/client";
import { cn } from "@/lib/utils";
import { deleteCountryAction, saveCountryAction, setCountryActiveAction } from "./actions";

export function AddCountryForm() {
  const tr = useTr();
  const router = useRouter();
  const [state, action] = useActionState(saveCountryAction.bind(null, null), null);
  const [form, setForm] = useState({ code: "", name: "" });
  useEffect(() => {
    if (state?.ok) {
      router.refresh();
      setForm({ code: "", name: "" });
    }
  }, [state, router]);
  return (
    <form action={action} className="card card-body">
      <p className="mb-3 text-sm font-semibold text-slate-900">{tr("Add a country")}</p>
      <div className="grid gap-3 sm:grid-cols-[110px_1fr_auto] sm:items-end">
        <label><span className="label text-xs">{tr("ISO code")}</span>
          <input name="code" value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value.toUpperCase().slice(0, 2) })} required pattern="[A-Za-z]{2}" maxLength={2} className="input font-mono uppercase placeholder:font-sans placeholder:normal-case" placeholder={tr("e.g. XK")} />
        </label>
        <label><span className="label text-xs">{tr("Name shown in dropdowns")}</span>
          <input name="name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required minLength={2} maxLength={80} className="input" placeholder={tr("e.g. Kosovo")} />
        </label>
        <SubmitButton pendingText={tr("Adding…")}><Plus className="h-4 w-4" />{" "}{tr("Add")}</SubmitButton>
      </div>
      <div className="mt-2"><FormMessage state={state} /></div>
    </form>
  );
}

/** Rename, show / hide and delete actions for one country row. */
export function CountryRow({ code, name, active, usedBy }: { code: string; name: string; active: boolean; usedBy: number }) {
  const tr = useTr();
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(name);
  const [state, action] = useActionState(saveCountryAction.bind(null, code), null);
  const [msg, setMsg] = useState<ActionState>(null);
  const [pending, start] = useTransition();
  useEffect(() => {
    if (state?.ok) {
      setEditing(false);
      router.refresh();
    }
  }, [state, router]);
  const run = (fn: () => Promise<ActionState>) => start(async () => {
    const r = await fn();
    setMsg(r?.error ? r : null);
    router.refresh();
  });
  return (
    <tr className={cn(!active && "bg-slate-50/70")}>
      <td className="mono text-xs font-semibold text-slate-700">{code}</td>
      <td>
        {editing ? (
          <form action={action} className="flex items-center gap-1.5">
            <input name="name" value={value} onChange={(e) => setValue(e.target.value)} required minLength={2} maxLength={80} className="input py-1" autoFocus aria-label={tr("Name for {0}", code)} />
            <button type="submit" className="btn-icon text-emerald-600" aria-label={tr("Save name")}><Check className="h-4 w-4" /></button>
            <button type="button" className="btn-icon" aria-label={tr("Cancel")} onClick={() => { setEditing(false); setValue(name); }}><X className="h-4 w-4" /></button>
          </form>
        ) : (
          <span className={cn("font-medium", active ? "text-slate-900" : "text-slate-400")}>{name}</span>
        )}
        {(state?.error || msg?.error) && <div className="mt-1"><FormMessage state={state?.error ? state : msg} /></div>}
      </td>
      <td>
        <span className={cn("rounded-full px-2 py-0.5 text-[11px] font-medium", active ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-500")}>{active ? tr("Shown") : tr("Hidden")}</span>
      </td>
      <td className="text-right text-sm tabular-nums text-slate-600">{usedBy ? usedBy.toLocaleString("en-US") : "—"}</td>
      <td className="w-px whitespace-nowrap text-right">
        <button className="btn-icon" title={tr("Rename")} aria-label={tr("Rename {0}", name)} onClick={() => setEditing(true)} disabled={pending || editing}><Pencil className="h-3.5 w-3.5" /></button>
        <button className="btn-icon" title={active ? tr("Hide from dropdowns") : tr("Show in dropdowns")} aria-label={active ? tr("Hide {0}", name) : tr("Show {0}", name)} disabled={pending}
          onClick={() => run(() => setCountryActiveAction(code, !active))}>
          {active ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
        </button>
        <button className="btn-icon text-slate-400 hover:text-red-600 disabled:opacity-30" title={usedBy ? tr("In use — hide it instead") : tr("Delete")} aria-label={tr("Delete {0}", name)} disabled={pending || usedBy > 0}
          onClick={async () => { if (await confirmDialog({ title: tr("Delete {0} ({1})?", name, code), message: tr("This cannot be undone."), confirmLabel: tr("Delete country"), danger: true })) run(() => deleteCountryAction(code)); }}>
          <Trash2 className="h-3.5 w-3.5" />
        </button>
      </td>
    </tr>
  );
}
