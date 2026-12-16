"use client";

import { useTr } from "#tr";
import { useRouter } from "next/navigation";
import { useActionState, useEffect, useRef, useState, useTransition } from "react";
import { TicketPercent, Trash2 } from "lucide-react";
import { Badge, EmptyState } from "@/components/ui";
import { FormMessage, SubmitButton, type ActionState } from "@/components/ui/client";
import { confirmDialog } from "@/components/ui/dialogs";
import type { Coupon } from "@/lib/services/ledger";
import { formatDate } from "@/lib/utils";
import { createCouponAction, deleteCouponAction, setCouponActiveAction } from "../payments/actions";

type PlanOption = { id: string; name: string };

function discountText(c: Coupon, tr: ReturnType<typeof useTr>) {
  const off = c.kind === "percent" ? tr("{0}% off", c.percentOff ?? 0) : tr("${0} off", c.amountOffUsd ?? 0);
  if (c.duration === "forever") return tr("{0}, every payment", off);
  if (c.duration === "repeating") return tr("{0} for {1} months", off, c.durationMonths ?? 0);
  return tr("{0}, first payment", off);
}

function status(c: Coupon, now: string): { label: string; tone: "green" | "slate" | "amber" | "red" } {
  if (!c.active) return { label: "Off", tone: "slate" };
  if (c.expiresAt && c.expiresAt <= now) return { label: "Expired", tone: "red" };
  if (c.maxRedemptions !== null && c.redemptions >= c.maxRedemptions) return { label: "Used up", tone: "amber" };
  if (c.startsAt && c.startsAt > now) return { label: "Scheduled", tone: "amber" };
  return { label: "Active", tone: "green" };
}

export function CouponList({ coupons, plans }: { coupons: Coupon[]; plans: PlanOption[] }) {
  const tr = useTr();
  const router = useRouter();
  const [msg, setMsg] = useState<ActionState>(null);
  const [busy, start] = useTransition();
  const now = new Date().toISOString();
  const planName = (id: string) => plans.find((p) => p.id === id)?.name ?? id;
  return (
    <div className="card mb-6">
      <div className="card-header"><h2 className="card-title">{tr("Codes")}</h2></div>
      {msg && <div className="px-5 pt-3"><FormMessage state={msg} /></div>}
      {!coupons.length ? <EmptyState icon={TicketPercent} title={tr("No coupons yet")} description={tr("Create a code below. Customers enter it on the Plan & billing page.")} /> : (
        <div className="overflow-x-auto">
          <table className="table">
            <thead><tr><th>{tr("Code")}</th><th>{tr("Discount")}</th><th>{tr("For")}</th><th>{tr("Valid")}</th><th className="text-right">{tr("Used")}</th><th>{tr("Status")}</th><th /></tr></thead>
            <tbody>
              {coupons.map((c) => {
                const st = status(c, now);
                const scope = c.appliesTo === "credits" ? tr("AI credit top-ups")
                  : [c.planIds.length ? c.planIds.map((id) => tr(planName(id))).join(", ") : c.appliesTo === "plans" ? tr("All plans") : tr("Plans and credits"),
                    c.cycles.length ? tr(c.cycles[0]) : ""].filter(Boolean).join(" · ");
                return (
                  <tr key={c.id}>
                    <td><span className="mono font-semibold">{c.code}</span>{c.description && <p className="text-xs text-slate-500">{c.description}</p>}</td>
                    <td className="text-sm">{discountText(c, tr)}</td>
                    <td className="text-sm">{scope}</td>
                    <td className="whitespace-nowrap text-xs text-slate-600">{c.startsAt ? formatDate(c.startsAt.slice(0, 10)) : tr("now")} – {c.expiresAt ? formatDate(c.expiresAt.slice(0, 10)) : tr("no end")}</td>
                    <td className="text-right tabular-nums text-sm">{c.redemptions}{c.maxRedemptions !== null ? ` / ${c.maxRedemptions}` : ""}<p className="text-xs text-slate-500">{tr("{0} per organization", c.perOrgLimit)}</p></td>
                    <td><Badge tone={st.tone}>{tr(st.label)}</Badge></td>
                    <td className="whitespace-nowrap text-right">
                      <button type="button" className="btn-secondary btn-sm" disabled={busy} onClick={() => start(async () => { const r = await setCouponActiveAction(c.id, !c.active); setMsg(r); router.refresh(); })}>
                        {c.active ? tr("Turn off") : tr("Turn on")}
                      </button>
                      {c.redemptions === 0 && (
                        <button type="button" className="ml-2 inline-flex items-center text-slate-400 hover:text-red-600" aria-label={tr("Delete {0}", c.code)} disabled={busy} onClick={async () => {
                          if (!(await confirmDialog({ title: tr("Delete {0}?", c.code), message: tr("The code stops working. It has not been used yet."), confirmLabel: tr("Delete"), danger: true }))) return;
                          start(async () => { const r = await deleteCouponAction(c.id); setMsg(r); router.refresh(); });
                        }}><Trash2 className="h-4 w-4" /></button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

export function CouponForm({ plans }: { plans: PlanOption[] }) {
  const tr = useTr();
  const router = useRouter();
  const form = useRef<HTMLFormElement>(null);
  const [state, action] = useActionState<ActionState, FormData>(createCouponAction, null);
  const [kind, setKind] = useState<"percent" | "amount">("percent");
  const [appliesTo, setAppliesTo] = useState<"all" | "plans" | "credits">("all");
  const [duration, setDuration] = useState<"once" | "repeating" | "forever">("once");
  useEffect(() => {
    if (!state?.ok) return;
    form.current?.reset();
    setKind("percent"); setAppliesTo("all"); setDuration("once");
    router.refresh();
  }, [state, router]);
  return (
    <form ref={form} action={action} className="card" autoComplete="off">
      <div className="card-header">
        <div>
          <h2 className="card-title">{tr("New coupon")}</h2>
          <p className="text-xs text-slate-500">{tr("Amounts are in US dollars and converted like prices when charging in rupees. GST is worked out on the discounted price.")}</p>
        </div>
      </div>
      <div className="card-body grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <label><span className="label">{tr("Code *")}</span><input name="code" className="input mono uppercase" required minLength={3} maxLength={32} pattern="[A-Za-z0-9_\-]{3,32}" placeholder="LAUNCH20" /></label>
        <label className="lg:col-span-3"><span className="label">{tr("Note (only admins see it)")}</span><input name="description" className="input" maxLength={200} placeholder={tr("e.g. Launch offer for webinar attendees")} /></label>
        <label><span className="label">{tr("Discount")}</span>
          <select name="kind" className="input" value={kind} onChange={(e) => setKind(e.target.value as "percent" | "amount")}>
            <option value="percent">{tr("Percentage")}</option>
            <option value="amount">{tr("Fixed amount (USD)")}</option>
          </select>
        </label>
        {kind === "percent"
          ? <label><span className="label">{tr("Percent off *")}</span><input name="percentOff" type="number" min="1" max="100" step="0.01" className="input" required /></label>
          : <label><span className="label">{tr("Amount off (USD) *")}</span><input name="amountOffUsd" type="number" min="0.01" step="0.01" className="input" required /></label>}
        <label><span className="label">{tr("Applies to")}</span>
          <select name="appliesTo" className="input" value={appliesTo} onChange={(e) => setAppliesTo(e.target.value as "all" | "plans" | "credits")}>
            <option value="all">{tr("Plans and AI credits")}</option>
            <option value="plans">{tr("Plans only")}</option>
            <option value="credits">{tr("AI credit top-ups only")}</option>
          </select>
        </label>
        <label><span className="label">{tr("How long (subscriptions)")}</span>
          <select name="duration" className="input" value={duration} onChange={(e) => setDuration(e.target.value as "once" | "repeating" | "forever")}>
            <option value="once">{tr("First payment only")}</option>
            <option value="repeating">{tr("For some months")}</option>
            <option value="forever">{tr("Every payment")}</option>
          </select>
        </label>
        {duration === "repeating" && <label><span className="label">{tr("Months *")}</span><input name="durationMonths" type="number" min="1" max="36" className="input" required /></label>}
        {appliesTo !== "credits" && (
          <>
            <fieldset className="sm:col-span-2">
              <legend className="label">{tr("Plans (none ticked: all)")}</legend>
              <div className="flex flex-wrap gap-3 text-sm">{plans.map((p) => <label key={p.id} className="flex items-center gap-1.5"><input type="checkbox" name="planIds" value={p.id} />{tr(p.name)}</label>)}</div>
            </fieldset>
            <fieldset>
              <legend className="label">{tr("Billing (none ticked: both)")}</legend>
              <div className="flex gap-3 text-sm">
                <label className="flex items-center gap-1.5"><input type="checkbox" name="cycles" value="monthly" />{tr("Monthly")}</label>
                <label className="flex items-center gap-1.5"><input type="checkbox" name="cycles" value="yearly" />{tr("Yearly")}</label>
              </div>
            </fieldset>
          </>
        )}
        <label><span className="label">{tr("Starts")}</span><input name="startsAt" type="date" className="input" /></label>
        <label><span className="label">{tr("Ends (last day)")}</span><input name="expiresAt" type="date" className="input" /></label>
        <label><span className="label">{tr("Total uses")}</span><input name="maxRedemptions" type="number" min="1" className="input" placeholder={tr("No limit")} /></label>
        <label><span className="label">{tr("Uses per organization")}</span><input name="perOrgLimit" type="number" min="1" defaultValue={1} className="input" /></label>
      </div>
      <div className="flex flex-wrap items-center gap-3 border-t border-slate-100 px-5 py-3">
        <SubmitButton className="btn-primary" pendingText={tr("Saving…")}>{tr("Create coupon")}</SubmitButton>
        <FormMessage state={state} />
      </div>
    </form>
  );
}
