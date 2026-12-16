"use client";

import { useTr } from "#tr";
import { useRouter } from "next/navigation";
import { useActionState, useEffect, useState } from "react";
import { FormMessage, SubmitButton } from "@/components/ui/client";
import { saveCreditPackAction } from "../actions";

export interface PackRow {
  id: string;
  name: string;
  credits: number;
  priceUsd: number;
  active: boolean;
  sold: number;
}

/** One editable AI credit top-up (or a blank form to add one). */
export function CreditPackForm({ pack }: { pack: PackRow | null }) {
  const tr = useTr();
  const router = useRouter();
  const [state, action] = useActionState(saveCreditPackAction.bind(null, pack?.id ?? null), null);
  const [v, setV] = useState({ id: pack?.id ?? "", name: pack?.name ?? "", credits: String(pack?.credits ?? ""), priceUsd: String(pack?.priceUsd ?? ""), active: pack?.active ?? true });
  useEffect(() => {
    if (!state?.ok) return;
    router.refresh();
    if (!pack) setV({ id: "", name: "", credits: "", priceUsd: "", active: true });
  }, [state, router, pack]);
  return (
    <form action={action} className="grid items-end gap-2 border-b border-slate-100 px-5 py-3 last:border-0 sm:grid-cols-[110px_1fr_110px_110px_auto_auto]">
      <label><span className="label text-xs">{tr("Id")}</span><input name="id" value={v.id} disabled={Boolean(pack)} onChange={(e) => setV({ ...v, id: e.target.value.toLowerCase() })} className="input font-mono text-xs" placeholder={tr("e.g. mega")} required /></label>
      <label><span className="label text-xs">{tr("Name")}</span><input name="name" value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} className="input" placeholder={tr("e.g. Mega top-up")} required /></label>
      <label><span className="label text-xs">{tr("Credits")}</span><input name="credits" type="number" min={1} value={v.credits} onChange={(e) => setV({ ...v, credits: e.target.value })} className="input" required /></label>
      <label><span className="label text-xs">{tr("Price (USD)")}</span><input name="priceUsd" type="number" step="0.01" min={0} value={v.priceUsd} onChange={(e) => setV({ ...v, priceUsd: e.target.value })} className="input" required /></label>
      <label className="flex items-center gap-1.5 pb-2 text-xs text-slate-700"><input type="checkbox" name="active" checked={v.active} onChange={(e) => setV({ ...v, active: e.target.checked })} />{" "}{tr("On sale")}</label>
      <div className="flex items-center gap-2">
        <SubmitButton className="btn-secondary btn-sm" pendingText={tr("Saving…")}>{pack ? tr("Save") : tr("Add")}</SubmitButton>
        {pack && <span className="text-[11px] text-slate-400 whitespace-nowrap">{tr("{0} sold", pack.sold)}</span>}
      </div>
      {(state?.error || state?.message) && <div className="sm:col-span-6"><FormMessage state={state} /></div>}
    </form>
  );
}
