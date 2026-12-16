"use client";

import { useTr } from "#tr";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Modal } from "@/components/ui/client";
import { formatMoney } from "@/lib/utils";
import { refundTransactionAction } from "./actions";

export function RefundButton({ id, left, currency, plan, provider }: { id: string; left: number; currency: "USD" | "INR"; plan: boolean; provider: string }) {
  const tr = useTr();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [amount, setAmount] = useState(String(left));
  const [endPlan, setEndPlan] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const full = Number(amount) >= left - 0.005;
  return (
    <>
      <button type="button" className="btn-secondary btn-sm" onClick={() => { setOpen(true); setError(null); setAmount(String(left)); }}>{tr("Refund")}</button>
      <Modal open={open} onClose={() => setOpen(false)} title={tr("Refund payment")}>
        <form className="space-y-4" onSubmit={(e) => {
          e.preventDefault();
          start(async () => {
            const r = await refundTransactionAction(id, Number(amount), plan && full && endPlan);
            if (r?.error) return setError(r.error);
            setOpen(false);
            router.refresh();
          });
        }}>
          <label className="block"><span className="label">{tr("Amount ({0})", currency)}</span>
            <input type="number" min="0.01" max={left} step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} className="input" required />
            <span className="hint">{tr("Up to {0}. The money goes back through {1} to the card or account that paid.", formatMoney(left, currency), provider === "stripe" ? "Stripe" : "Razorpay")}</span>
          </label>
          {plan && full && (
            <label className="flex items-start gap-2 text-sm">
              <input type="checkbox" checked={endPlan} onChange={(e) => setEndPlan(e.target.checked)} className="mt-0.5" />
              <span>{tr("End the plan it paid for now")}<span className="block text-xs text-slate-500">{provider === "stripe" ? tr("Cancels the Stripe subscription immediately.") : tr("Ends the paid period; the organization moves to the free plan.")}</span></span>
            </label>
          )}
          {!full && <p className="text-xs text-slate-500">{tr("A partial refund keeps the plan or credits.")}</p>}
          {!plan && full && <p className="text-xs text-slate-500">{tr("A full refund removes the AI credits it bought.")}</p>}
          {error && <p role="alert" className="text-sm text-red-600">{tr.message(error)}</p>}
          <div className="flex justify-end gap-2">
            <button type="button" className="btn-secondary" onClick={() => setOpen(false)}>{tr("Cancel")}</button>
            <button className="btn-primary bg-red-600 hover:bg-red-700" disabled={pending}>{pending ? tr("Refunding…") : tr("Refund {0}", formatMoney(Number(amount) || 0, currency))}</button>
          </div>
        </form>
      </Modal>
    </>
  );
}
