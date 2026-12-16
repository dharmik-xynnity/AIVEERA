"use client";

import { useTr } from "#tr";
import { useRouter } from "next/navigation";
import { openRazorpay } from "@/components/razorpay-checkout";
import { confirmDialog } from "@/components/ui/dialogs";
import { useState, useTransition } from "react";
import { Loader2, Sparkles } from "lucide-react";
import type { ActionState } from "@/components/ui/client";
import type { BillingResult } from "@/lib/services/billing";
import type { CouponTarget, Quote } from "@/lib/services/ledger";
import { CouponField, reviewPayment } from "@/components/billing/checkout";
import { cn, formatCharge, formatDate, type Charge } from "@/lib/utils";

export interface PackView {
  id: string;
  name: string;
  credits: number;
  priceUsd: number;
}

/** AI credit top-ups an organization can buy (Settings → Plan & billing). */
export function CreditPacks({ packs, purchases, unlimited, buy, onPaid, charge, quote, checkCoupon }: {
  packs: PackView[];
  purchases: { id: string; packName: string; credits: number; priceUsd: number; createdAt: string }[];
  unlimited: boolean;
  buy: (packId: string, couponCode: string | null) => Promise<BillingResult>;
  /** prices a purchase (coupon, GST) before paying */
  quote?: (target: CouponTarget, couponCode: string | null) => Promise<{ quote?: Quote; error?: string }>;
  checkCoupon?: (code: string) => Promise<{ label?: string; scope?: string; error?: string }>;
  /** confirms a Razorpay payment */
  onPaid: (orderId: string, paymentId: string, signature: string) => Promise<BillingResult>;
  /** the currency payments are charged in */
  charge?: Charge | null;
}) {
  const tr = useTr();
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<ActionState>(null);
  const [, start] = useTransition();
  const [code, setCode] = useState<string | null>(null);
  if (!packs.length) return null;
  return (
    <div className="card mb-6">
      <div className="card-header">
        <div>
          <h2 className="card-title flex items-center gap-2"><Sparkles className="h-4 w-4 text-violet-600" />{" "}{tr("AI credit top-ups")}</h2>
          <p className="text-xs text-slate-500">{unlimited ? tr("Your plan includes unlimited AI credits.") : tr("Extra credits for this month, on top of your plan. Top-ups expire at the end of the calendar month.")}</p>
        </div>
      </div>
      {!unlimited && checkCoupon && <div className="px-5 pt-4"><CouponField value={code} onChange={setCode} check={checkCoupon} scope="credits" /></div>}
      {!unlimited && (
        <div className="card-body grid gap-3 sm:grid-cols-3">
          {packs.map((p) => (
            <div key={p.id} className="flex flex-col rounded-xl border border-slate-200 p-4">
              <p className="text-sm font-semibold text-slate-900">{tr(p.name)}</p>
              <p className="mt-1 text-2xl font-semibold tracking-tight tabular-nums">{p.credits.toLocaleString("en-US")} <span className="text-sm font-normal text-slate-500">{tr("credits")}</span></p>
              <p className="text-xs text-slate-500">{tr("${0} · ${1} per 100 credits", p.priceUsd.toFixed(2), (p.priceUsd / p.credits * 100).toFixed(1))}</p>
              {charge?.currency === "INR" && charge.inrPerUsd ? <p className="text-xs text-slate-500">{tr("Charged as {0}", formatCharge(p.priceUsd, charge))}</p> : null}
              <button type="button" disabled={busy !== null} className={cn("btn-secondary btn-sm mt-3")}
                onClick={async () => {
                  setMsg(null);
                  const title = tr("Buy {0} AI credits?", p.credits.toLocaleString("en-US"));
                  if (quote) {
                    const q = await quote({ kind: "credits", packId: p.id }, code);
                    if (!q.quote) { setMsg({ error: q.error ?? "The price could not be worked out. Please try again." }); return; }
                    if (!(await reviewPayment(tr, { title, message: tr("They're valid until the end of this month."), quote: q.quote, confirmLabel: tr("Buy credits") }))) return;
                  } else if (!(await confirmDialog({ title, message: tr("They're valid until the end of this month."), confirmLabel: tr("Buy credits") }))) return;
                  setBusy(p.id);
                  start(async () => {
                    const r = await buy(p.id, code);
                    if (r.ok) setCode(null);
                    if (r.redirect) { window.location.assign(r.redirect); return; }
                    if (r.razorpay) {
                      try {
                        const paid = await openRazorpay(r.razorpay);
                        setMsg(paid ? await onPaid(paid.orderId, paid.paymentId, paid.signature) : { message: "The payment was cancelled. Nothing was charged." });
                      } catch (error) {
                        setMsg({ error: (error as Error).message });
                      }
                    } else setMsg(r);
                    setBusy(null);
                    router.refresh();
                  });
                }}>
                {busy === p.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}{" "}{tr("Buy for ${0}", p.priceUsd.toFixed(2))}
              </button>
            </div>
          ))}
        </div>
      )}
      {(msg?.message || msg?.error) && <p className={cn("px-5 pb-4 text-sm", msg.error ? "text-red-600" : "text-emerald-700")}>{tr.message(msg.error) ?? tr.message(msg.message)}</p>}
      {purchases.length > 0 && (
        <div className="border-t border-slate-100 px-5 py-3">
          <p className="mb-1 text-xs font-medium text-slate-500">{tr("Bought this month")}</p>
          <ul className="space-y-0.5 text-xs text-slate-700">
            {purchases.map((p) => <li key={p.id}>{tr("{0} · {1} credits · ${2} · {3}", tr(p.packName), p.credits.toLocaleString("en-US"), p.priceUsd.toFixed(2), formatDate(p.createdAt))}</li>)}
          </ul>
        </div>
      )}
    </div>
  );
}
