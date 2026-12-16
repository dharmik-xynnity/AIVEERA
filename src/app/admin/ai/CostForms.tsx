"use client";

import { useTr } from "#tr";
import { useRouter } from "next/navigation";
import { useActionState, useEffect, useState, useTransition } from "react";
import { Trash2 } from "lucide-react";
import { FormMessage, SubmitButton, type ActionState } from "@/components/ui/client";
import { setOrgAiExtraCreditsAction } from "../actions";
import { deleteModelPriceAction, saveModelPriceAction } from "./actions";

export interface PriceView {
  model: string;
  inputPerMtok: number;
  outputPerMtok: number;
  /** models in use by agents or providers with no matching price */
  unpriced?: boolean;
}

/** Editable list of model prices (USD per million tokens). */
export function ModelPrices({ prices, missing }: { prices: PriceView[]; missing: string[] }) {
  const tr = useTr();
  const router = useRouter();
  const [state, action] = useActionState(saveModelPriceAction, null);
  const [form, setForm] = useState({ model: "", inputPerMtok: "", outputPerMtok: "" });
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<ActionState>(null);
  useEffect(() => {
    if (state?.ok) {
      router.refresh();
      setForm({ model: "", inputPerMtok: "", outputPerMtok: "" });
    }
  }, [state, router]);
  return (
    <div className="card">
      <div className="card-header">
        <div>
          <h2 className="card-title">{tr("Model prices")}</h2>
          <p className="text-xs text-slate-500">{tr("USD per million tokens, from your provider's price list. Used to turn recorded token usage into cost. A price also applies to dated versions of the same model id.")}</p>
        </div>
      </div>
      {missing.length > 0 && (
        <p className="mx-5 mt-4 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800">
          {tr("No price set for")}{" "}{missing.map((m) => <code key={m} className="mono mr-1">{m}</code>)}{" "}{tr("— its usage is counted but shows no cost.")}
        </p>
      )}
      <table className="table">
        <thead><tr><th>{tr("Model")}</th><th className="text-right">{tr("Input / 1M")}</th><th className="text-right">{tr("Output / 1M")}</th><th /></tr></thead>
        <tbody>
          {prices.map((p) => (
            <tr key={p.model}>
              <td className="mono text-xs">{p.model}</td>
              <td className="text-right tabular-nums">${p.inputPerMtok.toFixed(2)}</td>
              <td className="text-right tabular-nums">${p.outputPerMtok.toFixed(2)}</td>
              <td className="w-20 text-right">
                <button className="mr-2 text-xs font-medium text-brand-700 hover:underline" title={tr("Edit")} onClick={() => setForm({ model: p.model, inputPerMtok: String(p.inputPerMtok), outputPerMtok: String(p.outputPerMtok) })}>{tr("Edit")}</button>
                <button className="btn-icon text-slate-400 hover:text-red-600" aria-label={tr("Remove price for {0}", p.model)} disabled={pending}
                  onClick={() => start(async () => { setMsg(await deleteModelPriceAction(p.model)); router.refresh(); })}><Trash2 className="h-3.5 w-3.5" /></button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <form action={action} className="card-footer grid gap-2 sm:grid-cols-[1fr_120px_120px_auto] sm:items-end">
        <label><span className="label text-xs">{tr("Model id")}</span><input name="model" value={form.model} onChange={(e) => setForm({ ...form, model: e.target.value })} className="input font-mono text-xs" placeholder={tr("e.g. gpt-5.1 or gemini-3-pro")} required /></label>
        <label><span className="label text-xs">{tr("Input $")}</span><input name="inputPerMtok" type="number" step="0.0001" min={0} value={form.inputPerMtok} onChange={(e) => setForm({ ...form, inputPerMtok: e.target.value })} className="input" required /></label>
        <label><span className="label text-xs">{tr("Output $")}</span><input name="outputPerMtok" type="number" step="0.0001" min={0} value={form.outputPerMtok} onChange={(e) => setForm({ ...form, outputPerMtok: e.target.value })} className="input" required /></label>
        <SubmitButton className="btn-primary" pendingText={tr("Saving…")}>{tr("Save price")}</SubmitButton>
        <div className="sm:col-span-4"><FormMessage state={state ?? msg} /></div>
      </form>
    </div>
  );
}

/** Extra monthly AI credits for one organization (admin top-up). */
export function OrgExtraCreditsForm({ orgId, value }: { orgId: string; value: number }) {
  const tr = useTr();
  const router = useRouter();
  const [state, action] = useActionState(setOrgAiExtraCreditsAction.bind(null, orgId), null);
  const [credits, setCredits] = useState(String(value));
  useEffect(() => { if (state?.ok) router.refresh(); }, [state, router]);
  return (
    <form action={action} className="mt-3 flex flex-wrap items-end gap-2">
      <label className="min-w-[160px] flex-1">
        <span className="label text-xs">{tr("Extra credits per month")}</span>
        <input name="aiExtraCredits" type="number" min={0} value={credits} onChange={(e) => setCredits(e.target.value)} className="input" />
      </label>
      <SubmitButton className="btn-secondary" pendingText={tr("Saving…")}>{tr("Save")}</SubmitButton>
      <div className="w-full"><FormMessage state={state} /></div>
    </form>
  );
}
