"use client";

import { useTr } from "#tr";
import Link from "next/link";
import { useState, useTransition } from "react";
import { Check, Clock, Sparkles } from "lucide-react";
import { openRazorpay } from "@/components/razorpay-checkout";
import { confirmDialog } from "@/components/ui/dialogs";
import { CouponField, reviewPayment } from "@/components/billing/checkout";
import { EnterpriseEnquiryButton, type EnquiryDefaults } from "@/components/EnterpriseEnquiryModal";
import { FEATURE_LABELS } from "@/lib/defaults";
import type { Plan, PlanId } from "@/lib/types";
import type { BillingResult } from "@/lib/services/billing";
import type { CouponTarget, Quote } from "@/lib/services/ledger";
import { cn, formatCharge, type Charge } from "@/lib/utils";

type Cycle = "monthly" | "yearly";

/** What a plan's AI credits are typically enough for (credits per action are configured per agent). */
function aiFeatureLines(credits: number) {
  if (credits === 0) return [];
  if (credits < 0) return ["AI design assistant, design import & translation", "AI wording, data questions & audit summaries"];
  if (credits < 100) return ["Try AI wording and the design assistant"];
  return ["AI design assistant, design import & translation", "AI wording, bulk mapping & data questions"];
}

/** The largest saving of yearly over twelve monthly payments, in whole percent (0 when none). */
export function yearlySaving(plans: Pick<Plan, "priceMonthly" | "priceYearly">[]): { max: number; same: boolean } {
  const savings = plans
    .filter((p) => p.priceMonthly && p.priceYearly)
    .map((p) => Math.round((1 - p.priceYearly! / (p.priceMonthly! * 12)) * 100))
    .filter((x) => x > 0);
  return { max: savings.length ? Math.max(...savings) : 0, same: savings.length > 0 && savings.every((x) => x === savings[0]) };
}

/** A USD price shown in the currency it is charged in. */
const shown = (usd: number, charge: Charge | null | undefined) => (charge?.currency === "INR" && charge.inrPerUsd ? formatCharge(usd, charge) : `$${usd.toLocaleString("en-US")}`);

export function PlanCards({ plans, current, currentCycle, onChange, onPaid, quote, checkCoupon, publicMode, subscribed, prepaidCycle, pending, charge, taxNote, enquiryDefaults }: {
  plans: Plan[];
  current?: PlanId;
  /** how the current plan is billed: the other cycle of the same plan can be switched to */
  currentCycle?: Cycle;
  onChange?: (id: PlanId, cycle: Cycle, couponCode: string | null) => Promise<BillingResult | null>;
  /** confirms a Razorpay payment */
  onPaid?: (orderId: string, paymentId: string, signature: string) => Promise<BillingResult>;
  /** prices a purchase (coupon, GST) before paying */
  quote?: (target: CouponTarget, couponCode: string | null) => Promise<{ quote?: Quote; error?: string; prorated?: boolean }>;
  checkCoupon?: (code: string) => Promise<{ label?: string; scope?: string; error?: string }>;
  publicMode?: boolean;
  /** there is a paid subscription, so a change is charged right away */
  subscribed?: boolean;
  /** the current plan is paid in advance for this cycle and can be renewed */
  prepaidCycle?: Cycle | null;
  /** a plan change waiting for the customer to approve the payment (Stripe) */
  pending?: { planId: PlanId; cycle: Cycle; invoiceUrl: string | null } | null;
  /** the currency payments are charged in */
  charge?: Charge | null;
  /** e.g. "Prices exclude 18% GST." */
  taxNote?: string | null;
  /** pre-fills the Enterprise sales enquiry modal when signed in */
  enquiryDefaults?: EnquiryDefaults;

}) {
  const tr = useTr();
  const [cycle, setCycle] = useState<Cycle>(prepaidCycle ?? currentCycle ?? "yearly");
  const [pendingTx, start] = useTransition();
  const [code, setCode] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ error?: string; message?: string } | null>(null);
  const basics = ["Unique certificate IDs & QR codes", "Public verification page", "SHA-256 fingerprinting", "PDF certificates", "Audit log"];
  const saving = yearlySaving(plans);

  async function choose(p: Plan, price: number | null) {
    setMsg(null);
    const samePlan = current === p.id;
    if (!price) {
      if (subscribed && !(await confirmDialog({ title: tr("Cancel your subscription?"), message: tr("You keep your plan until the end of the period you have paid for."), confirmLabel: tr("Cancel subscription"), danger: true }))) return;
    } else if (quote) {
      const q = await quote({ kind: "plan", planId: p.id, cycle }, code);
      if (!q.quote) { setMsg({ error: q.error ?? "The price could not be worked out. Please try again." }); return; }
      const title = samePlan && prepaidCycle === cycle ? tr("Renew {0}?", tr(p.name)) : tr("Switch to {0}?", `${tr(p.name)} (${tr(cycle)})`);
      if (!(await reviewPayment(tr, { title, quote: q.quote, prorated: q.prorated, confirmLabel: subscribed ? tr("Pay and switch") : tr("Continue to payment") }))) return;
    }
    start(async () => {
      const r = await onChange?.(p.id, cycle, code);
      if (r?.redirect) { window.location.assign(r.redirect); return; }
      if (r?.razorpay && onPaid) {
        try {
          const paid = await openRazorpay(r.razorpay);
          setMsg(paid ? await onPaid(paid.orderId, paid.paymentId, paid.signature) : { message: "The payment was cancelled. Nothing was charged." });
          if (paid) setCode(null);
        } catch (error) {
          setMsg({ error: (error as Error).message });
        }
        return;
      }
      if (r?.ok) setCode(null);
      setMsg(r ?? null);
    });
  }

  return (
    <div>
      <div className="mb-3 flex items-center justify-center gap-2">
        {(["monthly", "yearly"] as const).map((c) => (
          <button key={c} onClick={() => setCycle(c)} className={cn("rounded-full px-4 py-1.5 text-sm font-medium capitalize", cycle === c ? "bg-slate-900 text-white" : "bg-white text-slate-600 ring-1 ring-slate-200")}>
            {tr(c)} {c === "yearly" && saving.max > 0 && <span className="ml-1 text-xs text-emerald-400">{saving.same ? tr("save {0}%", saving.max) : tr("save up to {0}%", saving.max)}</span>}
          </button>
        ))}
      </div>
      {taxNote && <p className="mb-3 text-center text-xs text-slate-500">{tr.message(taxNote)}</p>}
      {!publicMode && checkCoupon && <div className="mb-4 flex justify-center"><CouponField value={code} onChange={setCode} check={checkCoupon} scope="plans" /></div>}
      {(msg?.error || msg?.message) && <p role="status" className={cn("mb-4 text-center text-sm", msg.error ? "text-red-600" : "text-emerald-700")}>{tr.message(msg.error) ?? tr.message(msg.message)}</p>}
      {/* as many columns as plans, up to four (plans can be added in Admin → Plans) */}
      <div className={cn("grid gap-5 md:grid-cols-2", plans.length === 3 ? "xl:grid-cols-3" : plans.length >= 4 ? "lg:grid-cols-3 2xl:grid-cols-4" : "")}>
        {plans.map((p) => {
          const price = cycle === "monthly" ? p.priceMonthly : p.priceYearly;
          const samePlan = current === p.id;
          // the same plan on the other cycle is a change too (monthly ↔ yearly)
          const isCurrent = samePlan && (!price || !currentCycle || currentCycle === cycle);
          const waiting = pending && pending.planId === p.id && pending.cycle === cycle;
          return (
            <div key={p.id} className={cn("card relative flex flex-col p-6", p.highlight && "ring-2 ring-brand-600")}>
              {p.highlight && <span className="absolute -top-3 left-6 rounded-full bg-brand-600 px-3 py-0.5 text-xs font-semibold text-white">{tr("Most popular")}</span>}
              <h3 className="text-lg font-semibold">{tr(p.name)}</h3>
              {samePlan && p.status !== "active" && (
                <p className="mt-1.5 inline-flex w-fit items-center rounded-md bg-amber-50 px-1.5 py-0.5 text-[11px] font-medium text-amber-800 ring-1 ring-amber-600/20 ring-inset" title={tr("Your organization keeps this plan and can renew it. It is no longer available to new customers.")}>
                  {tr("No longer offered · you keep it")}
                </p>
              )}
              <p className="mt-1 min-h-10 text-sm text-slate-500">{tr(p.description)}</p>
              <p className="mt-4">
                {price === null ? <span className="text-3xl font-semibold">{tr("Custom")}</span> : (<><span className="text-3xl font-semibold">{shown(price, charge)}</span><span className="text-sm text-slate-500">/{cycle === "monthly" ? tr("mo") : tr("yr")}</span></>)}
              </p>
              {price && charge?.currency === "INR" && charge.inrPerUsd ? <p className="mt-0.5 text-xs text-slate-500">{tr("about ${0}", price.toLocaleString("en-US"))}</p> : null}
              {price && cycle === "yearly" && p.priceMonthly ? <p className="mt-0.5 text-xs text-emerald-700">{tr("{0} a month, billed yearly", shown(Math.round((price / 12) * 100) / 100, charge))}</p> : null}
              <p className="mt-1 text-xs text-slate-500">
                {tr("{0} · {1} seat{2}", p.certificateLimit < 0 ? tr("Unlimited certificates") : tr("{0} certificates / month", p.certificateLimit.toLocaleString("en-US")), p.staffLimit < 0 ? tr("unlimited") : p.staffLimit, p.staffLimit === 1 ? "" : "s")}
              </p>
              <p className={cn("mt-3 flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium", p.aiCreditsMonthly === 0 ? "bg-slate-50 text-slate-500" : "bg-violet-50 text-violet-800")}>
                <Sparkles className="h-3.5 w-3.5 shrink-0" />
                {p.aiCreditsMonthly < 0 ? tr("Unlimited AI credits (fair use)") : p.aiCreditsMonthly === 0 ? tr("No AI features") : tr("{0} AI credits / month", p.aiCreditsMonthly.toLocaleString("en-US"))}
              </p>
              <ul className="mt-4 flex-1 space-y-2 text-sm">
                {basics.slice(0, 3).map((b) => <li key={b} className="flex gap-2 text-slate-600"><Check className="mt-0.5 h-4 w-4 shrink-0 text-emerald-500" />{tr(b)}</li>)}
                {p.features.map((f) => <li key={f} className="flex gap-2 text-slate-700"><Check className="mt-0.5 h-4 w-4 shrink-0 text-brand-600" />{tr(FEATURE_LABELS[f])}</li>)}
                {aiFeatureLines(p.aiCreditsMonthly).map((f) => <li key={f} className="flex gap-2 text-slate-700"><Sparkles className="mt-0.5 h-4 w-4 shrink-0 text-violet-600" />{tr(f)}</li>)}
              </ul>
              <div className="mt-6">
                {publicMode ? (p.id === "enterprise" ? (
                  <EnterpriseEnquiryButton label={tr("Contact sales")} className={p.highlight ? "btn-primary w-full" : "btn-secondary w-full"} defaults={enquiryDefaults} />
                ) : (
                  <Link href="/register" className={p.highlight ? "btn-primary w-full" : "btn-secondary w-full"}>
                    {p.id === "free" ? tr("Start free") : tr("Start trial")}
                  </Link>
                )) : waiting ? (
                  <div className="space-y-2">
                    <p className="flex items-center justify-center gap-1.5 text-xs font-medium text-amber-700"><Clock className="h-3.5 w-3.5" aria-hidden />{tr("Waiting for your payment")}</p>
                    {pending.invoiceUrl ? <a href={pending.invoiceUrl} className="btn-primary w-full">{tr("Approve payment")}</a> : null}
                  </div>
                ) : isCurrent && !(prepaidCycle && price) ? (<span className="btn-secondary w-full cursor-default">{tr("Current plan")}</span>) : p.id === "enterprise" ? (
                  <EnterpriseEnquiryButton label={tr("Contact sales")} className="btn-secondary w-full" defaults={enquiryDefaults} />
                ) : (
                  <button className={p.highlight ? "btn-primary w-full" : "btn-secondary w-full"} disabled={pendingTx} onClick={() => choose(p, price)}>
                    {!samePlan ? tr("Switch to {0}", tr(p.name)) : prepaidCycle === cycle ? tr("Renew") : cycle === "yearly" ? tr("Switch to yearly") : tr("Switch to monthly")}
                  </button>)}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
