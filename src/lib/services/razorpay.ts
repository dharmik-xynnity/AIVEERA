import { sqlQuery } from "@/lib/db/postgres";
import { getDb, mutate } from "@/lib/db/store";
import { recordAudit } from "@/lib/services/audit";
import {
  priceFor, recordRefund, recordTransaction, redemptionSql, removeCreditsOf, setDisputeStatus, transactionByPayment,
  type CouponTarget, type Quote, type TaxLine, type Transaction,
} from "@/lib/services/ledger";
import { queueEmail } from "@/lib/services/mail";
import { appUrl } from "@/lib/utils";
import {
  alreadyApplied, applyCreditPurchase, billingAccount, claimEvent, hasPrepaidPeriod, planPrice, systemActor,
  type BillingAccount, type BillingResult, type Cycle,
} from "@/lib/services/billing";
import { providerConfig, razorpay, validHmac, type ProviderConfig } from "@/lib/services/payments";
import type { Organization, PlanId, User } from "@/lib/types";
import { planChoiceError } from "@/lib/services/plans";

/**
 * Razorpay: one-time payments through Razorpay Checkout, for credit packs and for plans.
 * A plan is paid for one month or year in advance and does not renew by itself, so it needs no Razorpay Subscriptions.
 * Buying the same plan again adds a period; moving to another plan credits the unused part of the current period.
 * Plans and credits change only for an order that Razorpay reports as paid.
 */

/** An expired plan is kept this long, so a customer who renews late isn't interrupted. */
export const GRACE_DAYS = 3;
/** Customers are reminded to renew from this many days before the end. */
export const RENEW_DAYS = 7;

interface Order {
  id: string;
  amount: number;
  currency: string;
  status: "created" | "attempted" | "paid";
  notes: Record<string, string> | [];
}
interface Payment {
  id: string;
  order_id: string | null;
  status: "created" | "authorized" | "captured" | "refunded" | "failed";
  amount: number;
  currency: string;
}

async function config(): Promise<ProviderConfig> {
  const c = await providerConfig("razorpay");
  if (!c) throw new Error("Razorpay is not configured.");
  return c;
}

/** The amounts of an order, kept in its notes (Razorpay allows 15 notes of 256 characters) for the invoice. */
type OrderAmounts = { s: number; d: number; c: number; t: [string, number, number][]; code: string | null };
const packAmounts = (q: Quote): string => JSON.stringify({ s: q.subtotal, d: q.discount, c: q.credit, t: q.taxLines.map((l) => [l.name, l.percent, l.amount]), code: q.couponCode } satisfies OrderAmounts);
function unpackAmounts(note: string | undefined): OrderAmounts | null {
  try { return note ? (JSON.parse(note) as OrderAmounts) : null; } catch { return null; }
}

/** Prices a purchase in the provider's currency, with the organization's coupon and GST. */
export async function quoteRazorpay(orgId: string, target: CouponTarget, usd: number, couponCode: string | null, creditUsd = 0) {
  const c = await config();
  return priceFor(orgId, target, usd, couponCode, c.currency, c.inrPerUsd, creditUsd);
}

async function createOrder(org: Organization, user: User, q: Quote, description: string, notes: Record<string, string>): Promise<BillingResult> {
  const c = await config();
  const order = await razorpay<Order>(c, "POST", "/orders", {
    amount: Math.round(q.total * 100), currency: q.currency, payment_capture: 1,
    notes: { ...notes, organizationId: org.id, userId: user.id, couponId: notes.couponId ?? "", amounts: packAmounts(q) },
  });
  return { ok: true, quote: q, razorpay: { key: c.keyId!, orderId: order.id, amount: order.amount, currency: order.currency, description, name: user.name, email: user.email } };
}

export async function buyCreditsRazorpay(org: Organization, user: User, packId: string, couponCode: string | null = null): Promise<BillingResult> {
  const pack = (await getDb()).aiCreditPacks.find((p) => p.id === packId && p.active);
  if (!pack) return { error: "That top-up is no longer available." };
  const priced = await quoteRazorpay(org.id, { kind: "credits", packId }, pack.priceUsd, couponCode);
  if ("error" in priced) return priced;
  return createOrder(org, user, priced.quote, `${pack.name} — ${pack.credits} AI credits`, {
    kind: "credits", packId: pack.id, packName: pack.name, credits: String(pack.credits), priceUsd: String(pack.priceUsd),
    couponId: priced.coupon?.id ?? "", discountUsd: String(priced.quote.discountUsd),
  });
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/** USD value of the part of a prepaid period that is still ahead. */
export function unusedValue(a: Pick<BillingAccount, "periodStart" | "currentPeriodEnd" | "periodValue">, now = new Date()): number {
  if (!a.periodStart || !a.currentPeriodEnd || !a.periodValue) return 0;
  const start = Date.parse(a.periodStart);
  const end = Date.parse(a.currentPeriodEnd);
  if (end <= start) return 0;
  return round2(a.periodValue * Math.min(1, Math.max(0, (end - now.getTime()) / (end - start))));
}

/** The end of a period that starts at `from`: the same day next month or year, or that month's last day. */
export function addPeriod(from: Date, cycle: Cycle): Date {
  const months = cycle === "monthly" ? 1 : 12;
  const target = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth() + months, 1, from.getUTCHours(), from.getUTCMinutes(), from.getUTCSeconds(), from.getUTCMilliseconds()));
  const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(from.getUTCDate(), lastDay));
  return target;
}

const day = (iso: string) => new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });

/**
 * How a plan purchase works out for an organization: a first period, a renewal (added after the current period), a move
 * that starts now (the unused part of the current period is deducted), or, when that unused part covers the whole new
 * price (a cheaper plan), a move that starts when the current period ends.
 */
export async function planPurchase(orgId: string, planId: PlanId, cycle: Cycle, couponCode: string | null) {
  const db = await getDb();
  const org = db.organizations.find((o) => o.id === orgId);
  const notOffered = org ? planChoiceError(db, org, planId) : "That plan is no longer available.";
  if (notOffered) return { error: notOffered };
  const plan = db.plans.find((p) => p.id === planId);
  if (!plan) return { error: "That plan is no longer available." };
  const account = await billingAccount(orgId);
  const price = planPrice(plan, cycle);
  const running = hasPrepaidPeriod(account);
  if (!price) {
    if (planId !== "free") return { error: "That plan is arranged with our sales team." };
    if (running) return { error: `Your plan doesn't renew by itself. It ends on ${day(account!.currentPeriodEnd!)}.` };
    return { error: "There is no subscription to cancel." };
  }
  if (running && account!.next) {
    const next = (await getDb()).plans.find((p) => p.id === account!.next!.planId);
    return { error: `The ${next?.name ?? account!.next.planId} plan is already paid to start on ${day(account!.currentPeriodEnd!)}.` };
  }
  const renewal = running && account!.planId === planId && account!.cycle === cycle;
  const unused = running && !renewal ? unusedValue(account!) : 0;
  // the unused part pays for the whole new plan: it starts when the current period ends, and is paid in full
  const scheduled = unused > 0 && unused >= price - 1;
  const credit = scheduled ? 0 : unused;
  const priced = await quoteRazorpay(orgId, { kind: "plan", planId, cycle }, price, couponCode, credit);
  if ("error" in priced) return priced;
  const startsAt = renewal || scheduled ? account!.currentPeriodEnd! : null;
  return { plan, price, account, credit, scheduled, startsAt, ...priced };
}

/** Starts the payment for a plan (see planPurchase). */
export async function changePlanRazorpay(org: Organization, user: User, planId: PlanId, cycle: Cycle, couponCode: string | null = null): Promise<BillingResult> {
  const p = await planPurchase(org.id, planId, cycle, couponCode);
  if ("error" in p) return { error: p.error };
  if (p.quote.total < 1) return { error: "The amount due is too small to pay online. Please contact support." };
  const due = round2(p.price - p.credit - p.quote.discountUsd);
  return createOrder(org, user, { ...p.quote, startsAt: p.startsAt }, `AIVEERA ${p.plan.name} (${cycle})`, {
    kind: "plan", planId, cycle, priceUsd: String(p.price), dueUsd: String(Math.max(due, 0.01)), replaces: p.account?.subscriptionId ?? "",
    schedule: p.scheduled ? "next" : "", couponId: p.coupon?.id ?? "", discountUsd: String(p.quote.discountUsd),
  });
}

/** Claims the step that follows an account's current state: whoever else tries the same step fails and reads again. */
const nextStep = (orgId: string, a: Pick<BillingAccount, "subscriptionId" | "status"> | null) => ({ id: `after:${orgId}:${a?.subscriptionId ?? ""}:${a?.status ?? ""}`, type: "razorpay.step" });

/** Gives the organization the period an order paid for, once. */
async function applyPlanOrder(order: Order, event: { id: string; type: string } | null) {
  for (let attempt = 0; attempt < 5; attempt++) {
    if ((await sqlQuery("SELECT 1 FROM billing_events WHERE id = $1", [order.id])).rowCount) return;
    try {
      return await applyPlanOrderOnce(order, event);
    } catch (error) {
      if (!alreadyApplied(error)) throw error;
    }
  }
  throw new Error(`Order ${order.id} could not be applied`);
}

async function applyPlanOrderOnce(order: Order, event: { id: string; type: string } | null) {
  const m = order.notes as Record<string, string>;
  const orgId = m.organizationId;
  const cycle: Cycle = m.cycle === "yearly" ? "yearly" : "monthly";
  const price = Number(m.priceUsd);
  const discount = Number(m.discountUsd ?? 0);
  // what the period is worth: its price less a coupon (the deducted unused time was paid before)
  const due = Number(m.dueUsd) + discount;
  if (!orgId || !(price > 0) || !(due > 0)) throw new Error(`Order ${order.id} has no plan`);
  const account = await billingAccount(orgId);
  if (m.schedule === "next" && hasPrepaidPeriod(account) && !account!.next) {
    // starts when the current period ends (startScheduledPeriods); until then the current plan stays
    const start = new Date(account!.currentPeriodEnd!);
    await mutate((d) => {
      d.sql.push(...claimEvent({ id: order.id, type: "razorpay.plan_order" }), ...claimEvent(event), ...claimEvent(nextStep(orgId, account)), {
        text: `UPDATE billing_accounts SET next_plan_id = $2, next_cycle = $3, next_period_end = $4, next_period_value = $5, next_order_id = $6, updated_at = now() WHERE organization_id = $1`,
        params: [orgId, m.planId, cycle, addPeriod(start, cycle).toISOString(), round2(price - discount), order.id],
      });
      const buyer = d.users.find((u) => u.id === m.userId);
      recordAudit(d, { ...systemActor(orgId), user: buyer ? { id: buyer.id, name: buyer.name } : null }, {
        action: "billing.plan_scheduled", entityType: "organization", entityId: orgId, newValue: { planId: m.planId, billingCycle: cycle, startsAt: start.toISOString() }, metadata: { source: "razorpay", order: order.id },
      });
    });
    return;
  }
  await mutate((d) => {
    const o = d.organizations.find((x) => x.id === orgId);
    d.sql.push(...claimEvent({ id: order.id, type: "razorpay.plan_order" }), ...claimEvent(event));
    if (!o || !d.plans.some((p) => p.id === m.planId)) return;
    d.sql.push(...claimEvent(nextStep(orgId, account)));
    const now = new Date();
    const running = hasPrepaidPeriod(account);
    const extend = running && account!.planId === m.planId && account!.cycle === cycle;
    const start = extend ? new Date(account!.currentPeriodEnd!) : now;
    let end = addPeriod(start, cycle);
    // the discount was for a period that has been replaced since: give the time that was paid for
    if (due < price && (account?.subscriptionId ?? "") !== m.replaces) end = new Date(start.getTime() + (end.getTime() - start.getTime()) * (due / price));
    const value = extend ? (account!.periodValue ?? 0) + due : due < price && (account?.subscriptionId ?? "") === m.replaces ? round2(price - discount) : due;
    d.sql.push({
      text: `INSERT INTO billing_accounts (organization_id, provider, subscription_id, subscription_status, plan_id, billing_cycle, current_period_end, cancel_at_period_end, period_start, period_value, updated_at)
             VALUES ($1,'razorpay',$2,'active',$3,$4,$5,true,$6,$7,now())
             ON CONFLICT (organization_id) DO UPDATE SET provider = 'razorpay', subscription_id = $2, subscription_status = 'active', plan_id = $3, billing_cycle = $4,
               current_period_end = $5, cancel_at_period_end = true, period_start = $6, period_value = $7, updated_at = now(), reminder_stage = 0,
               pending_plan_id = NULL, pending_cycle = NULL, pending_invoice_url = NULL, pending_expires_at = NULL`,
      params: [orgId, order.id, m.planId, cycle, end.toISOString(), extend ? account!.periodStart : start.toISOString(), value],
    });
    const previous = { planId: o.planId, billingCycle: o.billingCycle };
    o.planId = m.planId as PlanId;
    o.billingCycle = cycle;
    o.updatedAt = now.toISOString();
    const buyer = d.users.find((u) => u.id === m.userId);
    recordAudit(d, { ...systemActor(orgId), user: buyer ? { id: buyer.id, name: buyer.name } : null }, {
      action: "organization.plan_changed", entityType: "organization", entityId: orgId, previousValue: previous,
      newValue: { planId: o.planId, billingCycle: cycle, paidUntil: end.toISOString() }, metadata: { source: "razorpay", order: order.id },
    });
  });
}

async function applyOrder(order: Order, event: { id: string; type: string } | null, paymentId: string | null = null) {
  if (order.status !== "paid") return false;
  const m = Array.isArray(order.notes) ? {} : order.notes;
  if (m.kind === "credits") await applyCreditPurchase(order.id, m, "razorpay", event);
  else if (m.kind === "plan") await applyPlanOrder(order, event);
  else return false; // not one of ours
  await recordRazorpayOrder(order, paymentId).catch((error) => console.error("[billing] transaction", error));
  return true;
}

/** Records a paid order once, with the GST and discount it was priced with. */
async function recordRazorpayOrder(order: Order, paymentId: string | null): Promise<Transaction | null> {
  const m = order.notes as Record<string, string>;
  if (!m.organizationId) return null;
  if (!paymentId) {
    const payments = await razorpay<{ items: Payment[] }>(await config(), "GET", `/orders/${order.id}/payments`);
    paymentId = payments.items.find((p) => p.status === "captured" || p.status === "refunded")?.id ?? null;
  }
  const total = order.amount / 100;
  const a = unpackAmounts(m.amounts) ?? { s: total, d: 0, c: 0, t: [], code: null };
  const taxLines: TaxLine[] = a.t.map(([name, percent, amount]) => ({ name, percent, amount }));
  const plan = m.kind === "plan" ? (await getDb()).plans.find((p) => p.id === m.planId) : null;
  const description = m.kind === "plan"
    ? `AIVEERA ${plan?.name ?? m.planId} (${m.cycle})${m.schedule === "next" ? ", from the end of the current period" : ""}${a.c ? ", less unused time" : ""}`
    : `${m.packName ?? "AI credits"} — ${Number(m.credits).toLocaleString("en-US")} AI credits`;
  const tx = await recordTransaction({
    organizationId: m.organizationId, provider: "razorpay", providerRef: order.id, paymentRef: paymentId, kind: m.kind === "plan" ? "plan" : "credits", description,
    planId: m.planId ?? null, cycle: m.cycle ?? null, credits: m.kind === "credits" ? Number(m.credits) || null : null, currency: order.currency.toUpperCase() === "INR" ? "INR" : "USD",
    subtotal: a.s, discount: round2(a.d + a.c), taxLines, total, couponCode: a.code, createdBy: m.userId ?? null,
  });
  if (tx && m.couponId) await mutate((d) => { d.sql.push(redemptionSql(m.couponId, m.organizationId, "razorpay", order.id, Number(m.discountUsd ?? 0))); });
  return tx;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Razorpay Checkout finished in the browser. The signature proves it, and the order is read back from Razorpay. */
export async function confirmRazorpay(orgId: string, orderId: string, paymentId: string, signature: string): Promise<BillingResult> {
  const c = await config();
  if (!/^order_\w+$/.test(orderId) || !/^pay_\w+$/.test(paymentId) || !validHmac(`${orderId}|${paymentId}`, signature, c.secret)) return { error: "This payment could not be verified." };
  const payment = await razorpay<Payment>(c, "GET", `/payments/${paymentId}`);
  if (payment.status === "authorized") {
    // the account captures by hand: capture now, as the order asked for
    await razorpay(c, "POST", `/payments/${paymentId}/capture`, { amount: payment.amount, currency: payment.currency }).catch((error) => console.error("[billing] capture", error));
  }
  for (let attempt = 0; attempt < 4; attempt++) {
    if (attempt) await sleep(1000);
    const order = await razorpay<Order>(c, "GET", `/orders/${orderId}`);
    if ((Array.isArray(order.notes) ? "" : order.notes.organizationId) !== orgId) return { error: "This payment could not be verified." };
    if (await applyOrder(order, null, paymentId)) {
      const m = order.notes as Record<string, string>;
      if (m.schedule === "next") return { ok: true, message: "Thank you, your payment was received. The new plan starts when your current period ends." };
      return { ok: true, message: "Thank you, your payment was received." };
    }
  }
  return { ok: true, message: "Your payment is being confirmed. Your plan or credits are updated as soon as it arrives." };
}

export interface RazorpayEvent {
  type: string;
  orderId: string | null;
  paymentId: string | null;
  refund: { id: string; amount: number } | null;
  dispute: { status: string } | null;
}

/** Verifies a webhook's signature. Null when it isn't from Razorpay. */
export async function readRazorpayEvent(payload: string, signature: string): Promise<RazorpayEvent | null> {
  const c = await config();
  if (!c.webhookSecret || !validHmac(payload, signature, c.webhookSecret)) return null;
  const body = JSON.parse(payload) as {
    event?: string;
    payload?: {
      order?: { entity?: { id?: string } };
      payment?: { entity?: { id?: string; order_id?: string | null } };
      refund?: { entity?: { id?: string; payment_id?: string; amount?: number } };
      dispute?: { entity?: { status?: string; payment_id?: string } };
    };
  };
  const p = body.payload ?? {};
  const refund = p.refund?.entity?.id ? { id: p.refund.entity.id, amount: Number(p.refund.entity.amount ?? 0) } : null;
  return {
    type: body.event ?? "", orderId: p.order?.entity?.id ?? p.payment?.entity?.order_id ?? null,
    paymentId: p.payment?.entity?.id ?? p.refund?.entity?.payment_id ?? p.dispute?.entity?.payment_id ?? null,
    refund, dispute: p.dispute?.entity ? { status: p.dispute.entity.status ?? "" } : null,
  };
}

/** Applies an event once. Returns false when it changed nothing. */
export async function handleRazorpayEvent(id: string, event: RazorpayEvent): Promise<boolean> {
  if ((await sqlQuery("SELECT 1 FROM billing_events WHERE id = $1", [id])).rowCount) return false;
  try {
    if (["order.paid", "payment.captured"].includes(event.type) && event.orderId) {
      // events can arrive out of order, so the current state is read back from Razorpay
      return await applyOrder(await razorpay<Order>(await config(), "GET", `/orders/${encodeURIComponent(event.orderId)}`), { id, type: event.type }, event.paymentId);
    }
    const tx = event.paymentId ? await transactionByPayment("razorpay", event.paymentId) : null;
    if (!tx) return false;
    if (event.type === "refund.processed" && event.refund) {
      await applyRazorpayRefund(tx, event.refund.id, event.refund.amount / 100, null);
    } else if (event.type.startsWith("payment.dispute.") && event.dispute) {
      const state = event.type === "payment.dispute.won" || event.dispute.status === "won" ? "won"
        : event.type === "payment.dispute.lost" || event.dispute.status === "lost" ? "lost" : "open";
      await setDisputeStatus(tx, state);
      if (state === "lost") await takeBack(tx, "dispute lost");
    } else return false;
    await sqlQuery("INSERT INTO billing_events (id, type) VALUES ($1, $2) ON CONFLICT DO NOTHING", [id, event.type]);
    return true;
  } catch (error) {
    if (alreadyApplied(error)) return false;
    throw error;
  }
}

/** Takes back what a payment bought: its credits, or the period it paid for (now, or before it starts). */
async function takeBack(tx: Transaction, reason: string) {
  if (tx.kind === "credits") return removeCreditsOf(tx, reason);
  if (tx.kind !== "plan") return;
  const a = await billingAccount(tx.organizationId);
  if (a?.next?.orderId === tx.providerRef) {
    await sqlQuery("UPDATE billing_accounts SET next_plan_id = NULL, next_cycle = NULL, next_period_end = NULL, next_period_value = NULL, next_order_id = NULL, updated_at = now() WHERE organization_id = $1", [tx.organizationId]);
    return;
  }
  if (a?.provider !== "razorpay" || a.subscriptionId !== tx.providerRef || a.status !== "active") return;
  await mutate((d) => {
    d.sql.push(...claimEvent(nextStep(tx.organizationId, a)), { text: "UPDATE billing_accounts SET subscription_status = 'canceled', updated_at = now() WHERE organization_id = $1", params: [tx.organizationId] });
    const o = d.organizations.find((x) => x.id === tx.organizationId);
    if (!o || o.planId !== a.planId) return;
    const previous = { planId: o.planId };
    o.planId = "free";
    o.updatedAt = new Date().toISOString();
    recordAudit(d, systemActor(o.id), { action: "organization.plan_changed", entityType: "organization", entityId: o.id, previousValue: previous, newValue: { planId: "free" }, metadata: { source: "razorpay", reason, transaction: tx.id } });
  });
}

async function applyRazorpayRefund(tx: Transaction, refundId: string, amount: number, adminId: string | null, endPlan = true) {
  const { created, full } = await recordRefund(tx, refundId, amount, adminId);
  if (created && full && (tx.kind === "credits" || endPlan)) await takeBack(tx, "refunded");
}

/** Refunds (part of) a Razorpay payment from Admin → Transactions. A full refund of a plan ends it when `endPlan`. */
export async function refundRazorpay(tx: Transaction, amount: number, endPlan: boolean, adminId: string): Promise<void> {
  if (!tx.paymentRef) throw new Error("This payment has no Razorpay payment to refund.");
  const refund = await razorpay<{ id: string; amount: number }>(await config(), "POST", `/payments/${encodeURIComponent(tx.paymentRef)}/refund`, {
    amount: Math.round(amount * 100), notes: { transaction: tx.id },
  });
  await applyRazorpayRefund(tx, refund.id, refund.amount / 100, adminId, endPlan);
}

/** Starts the periods that were bought to follow the current one (a move to a cheaper plan), once the current one ended. */
export async function startScheduledPeriods(now = new Date()): Promise<number> {
  const { rows } = await sqlQuery(
    "SELECT organization_id FROM billing_accounts WHERE provider = 'razorpay' AND next_plan_id IS NOT NULL AND current_period_end <= $1", [now.toISOString()]);
  let started = 0;
  for (const r of rows) {
    const a = await billingAccount(r.organization_id);
    if (!a?.next || !a.currentPeriodEnd) continue;
    const next = a.next;
    try {
      await mutate((d) => {
        d.sql.push(...claimEvent(nextStep(r.organization_id, a)), {
          text: `UPDATE billing_accounts SET subscription_id = $2, subscription_status = 'active', plan_id = $3, billing_cycle = $4, period_start = current_period_end,
                   current_period_end = $5, period_value = $6, reminder_stage = 0, next_plan_id = NULL, next_cycle = NULL, next_period_end = NULL,
                   next_period_value = NULL, next_order_id = NULL, updated_at = now() WHERE organization_id = $1`,
          params: [r.organization_id, next.orderId, next.planId, next.cycle, next.periodEnd, next.value],
        });
        const o = d.organizations.find((x) => x.id === r.organization_id);
        if (!o) return;
        const previous = { planId: o.planId, billingCycle: o.billingCycle };
        o.planId = next.planId;
        o.billingCycle = next.cycle;
        o.updatedAt = now.toISOString();
        recordAudit(d, systemActor(o.id), {
          action: "organization.plan_changed", entityType: "organization", entityId: o.id, previousValue: previous,
          newValue: { planId: next.planId, billingCycle: next.cycle, paidUntil: next.periodEnd }, metadata: { source: "razorpay", order: next.orderId, reason: "scheduled change" },
        });
      });
      started++;
    } catch (error) {
      if (!alreadyApplied(error)) throw error;
    }
  }
  return started;
}

/** Days before the end of a prepaid period at which the renewal email goes out; the last one is sent when it has ended. */
export const REMINDER_DAYS = [7, 1];

/** Emails organization admins before (and when) a prepaid plan ends, once per stage. */
export async function sendRenewalReminders(now = new Date()): Promise<number> {
  const { rows } = await sqlQuery(
    `SELECT organization_id, plan_id, current_period_end, reminder_stage FROM billing_accounts
     WHERE provider = 'razorpay' AND subscription_status = 'active' AND next_plan_id IS NULL AND current_period_end < $1`,
    [new Date(now.getTime() + REMINDER_DAYS[0] * 864e5).toISOString()]);
  let sent = 0;
  for (const r of rows) {
    const end = new Date(r.current_period_end);
    const daysLeft = (end.getTime() - now.getTime()) / 864e5;
    // stage 1: a week before, 2: the day before, 3: ended (during the days of grace)
    const stage = daysLeft <= 0 ? 3 : daysLeft <= REMINDER_DAYS[1] ? 2 : 1;
    if (stage <= Number(r.reminder_stage)) continue;
    const claimed = await sqlQuery("UPDATE billing_accounts SET reminder_stage = $2 WHERE organization_id = $1 AND reminder_stage < $2 AND current_period_end = $3",
      [r.organization_id, stage, r.current_period_end]);
    if (!claimed.rowCount) continue; // another server sent it
    await mutate((d) => {
      const org = d.organizations.find((o) => o.id === r.organization_id);
      if (!org || org.planId !== r.plan_id) return;
      const plan = d.plans.find((p) => p.id === r.plan_id);
      const graceDate = day(new Date(end.getTime() + GRACE_DAYS * 864e5).toISOString());
      const admins = d.users.filter((u) => u.status === "active" && (
        (u.organizationId === org.id && u.role === "org_admin")
        || (d.memberships ?? []).some((m) => m.userId === u.id && m.organizationId === org.id && m.role === "org_admin" && m.status === "active")));
      for (const u of admins) {
        queueEmail(d, "plan_renewal_due", u.email, {
          name: u.name, organization: org.name, plan: plan?.name ?? r.plan_id, endDate: day(end.toISOString()), graceDate, link: `${appUrl()}/app/settings/billing`,
        }, org);
        sent++;
      }
    });
  }
  return sent;
}

/** Moves organizations back to the free plan when their prepaid period (and the days of grace) ended. */
export async function endExpiredPlans(now = new Date()): Promise<number> {
  const limit = new Date(now.getTime() - GRACE_DAYS * 864e5).toISOString();
  const { rows } = await sqlQuery(
    "SELECT organization_id, subscription_id, plan_id FROM billing_accounts WHERE provider = 'razorpay' AND subscription_status = 'active' AND current_period_end < $1", [limit]);
  let ended = 0;
  for (const r of rows) {
    try {
      await mutate((d) => {
        d.sql.push(...claimEvent(nextStep(r.organization_id, { subscriptionId: r.subscription_id, status: "active" })), {
          text: "UPDATE billing_accounts SET subscription_status = 'canceled', updated_at = now() WHERE organization_id = $1", params: [r.organization_id],
        });
        const o = d.organizations.find((x) => x.id === r.organization_id);
        if (!o || o.planId !== r.plan_id) return; // a plan set by an administrator stays
        const previous = { planId: o.planId };
        o.planId = "free";
        o.updatedAt = now.toISOString();
        recordAudit(d, systemActor(o.id), {
          action: "organization.plan_changed", entityType: "organization", entityId: o.id, previousValue: previous, newValue: { planId: "free" }, metadata: { source: "razorpay", reason: "period ended" },
        });
      });
      ended++;
    } catch (error) {
      if (!alreadyApplied(error)) throw error; // renewed this very moment, or ended by another server
    }
  }
  return ended;
}

/** When the organization's prepaid plan ends, if that is soon (or it just ended); for the console banner. */
export async function renewalDue(orgId: string, now = new Date()): Promise<{ date: string; ended: boolean } | null> {
  const a = await billingAccount(orgId);
  if (a?.provider !== "razorpay" || a.status !== "active" || !a.currentPeriodEnd) return null;
  if (Date.parse(a.currentPeriodEnd) - now.getTime() > RENEW_DAYS * 864e5) return null;
  return { date: day(a.currentPeriodEnd), ended: a.currentPeriodEnd < now.toISOString() };
}
