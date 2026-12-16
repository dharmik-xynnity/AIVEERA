import Stripe from "stripe";
import { newId } from "@/lib/crypto";
import { sqlQuery } from "@/lib/db/postgres";
import { getDb, mutate } from "@/lib/db/store";
import { recordAudit, type ActorContext } from "@/lib/services/audit";
import {
  priceFor, recordRefund, recordTransaction, redemptionSql, removeCreditsOf, setDisputeStatus, transactionByPayment,
  type Coupon, type Quote, type TaxLine, type TaxRate, type Transaction,
} from "@/lib/services/ledger";
import { minorUnits, providerConfig, stripeFor, type Currency, type PaymentProvider } from "@/lib/services/payments";
import type { Organization, Plan, PlanId, User } from "@/lib/types";
import { planChoiceError } from "@/lib/services/plans";
import { appUrl } from "@/lib/utils";

/**
 * Plans and AI credit packs (card details never reach AIVEERA). The administrator chooses the provider for new payments
 * in Admin → Payments; see payments.ts.
 *  - Stripe: subscriptions and one-time payments through Stripe Checkout (this file). Stripe is the source of truth:
 *    plans and credits change only when Stripe says so.
 *  - Razorpay: prepaid periods and one-time payments, see razorpay.ts.
 * A subscription keeps being managed by the provider it was bought with, also after the administrator switches.
 */

export type Cycle = "monthly" | "yearly";
/** What the browser needs to open Razorpay Checkout. Nothing in it is secret. */
export interface RazorpayCheckout {
  key: string;
  orderId: string;
  amount: number;
  currency: string;
  description: string;
  name: string;
  email: string;
}
export type BillingResult = { ok?: boolean; error?: string; message?: string; redirect?: string; razorpay?: RazorpayCheckout; quote?: Quote };

async function stripeConfig() {
  const config = await providerConfig("stripe");
  if (!config) throw new Error("Stripe is not configured.");
  return config;
}
const stripe = async () => stripeFor((await stripeConfig()).secret);
const isMissing = (error: unknown) => (error as Stripe.errors.StripeError).code === "resource_missing";

export interface BillingAccount {
  organizationId: string;
  /** the provider of the subscription (or prepaid period) */
  provider: PaymentProvider;
  customerId: string | null;
  subscriptionId: string | null;
  status: string | null;
  planId: PlanId | null;
  cycle: Cycle | null;
  currentPeriodEnd: string | null;
  cancelAtPeriodEnd: boolean;
  /** prepaid periods only */
  periodStart: string | null;
  periodValue: number | null;
  /** Stripe: a plan change waiting for the customer to approve or pay the difference */
  pending: { planId: PlanId; cycle: Cycle; invoiceUrl: string | null; expiresAt: string } | null;
  /** Razorpay: a period bought to start when the current one ends */
  next: { planId: PlanId; cycle: Cycle; periodEnd: string; value: number; orderId: string } | null;
  /** Razorpay: renewal reminders sent for the current period */
  reminderStage: number;
}

/** Statuses in which a subscription still exists and should be changed rather than bought again. */
const LIVE = new Set(["active", "trialing", "past_due", "unpaid", "paused"]);
/** Statuses that give access to the plan (past_due keeps it while Stripe retries the payment). */
const ENTITLED = new Set(["active", "trialing", "past_due"]);
/** A Stripe subscription that renews by itself. */
export const hasLiveSubscription = (a: BillingAccount | null) => Boolean(a?.provider === "stripe" && a.subscriptionId && LIVE.has(a.status ?? ""));
/** A paid Razorpay period that has not ended. */
export const hasPrepaidPeriod = (a: BillingAccount | null) =>
  Boolean(a?.provider === "razorpay" && a.status === "active" && a.currentPeriodEnd && a.currentPeriodEnd > new Date().toISOString());

export async function billingAccount(orgId: string): Promise<BillingAccount | null> {
  const r = (await sqlQuery("SELECT * FROM billing_accounts WHERE organization_id = $1", [orgId])).rows[0];
  return r ? {
    organizationId: r.organization_id, provider: r.provider, customerId: r.customer_id, subscriptionId: r.subscription_id, status: r.subscription_status,
    planId: r.plan_id, cycle: r.billing_cycle, currentPeriodEnd: r.current_period_end ? new Date(r.current_period_end).toISOString() : null,
    cancelAtPeriodEnd: r.cancel_at_period_end, periodStart: r.period_start ? new Date(r.period_start).toISOString() : null,
    periodValue: r.period_value === null ? null : Number(r.period_value),
    pending: r.pending_plan_id && r.pending_expires_at && new Date(r.pending_expires_at) > new Date()
      ? { planId: r.pending_plan_id, cycle: r.pending_cycle, invoiceUrl: r.pending_invoice_url, expiresAt: new Date(r.pending_expires_at).toISOString() } : null,
    next: r.next_plan_id && r.next_period_end
      ? { planId: r.next_plan_id, cycle: r.next_cycle, periodEnd: new Date(r.next_period_end).toISOString(), value: Number(r.next_period_value ?? 0), orderId: r.next_order_id } : null,
    reminderStage: Number(r.reminder_stage ?? 0),
  } : null;
}

const productId = (planId: string) => `aiveera_plan_${planId}`;
const planOfProduct = (product: string) => (product.startsWith("aiveera_plan_") ? (product.slice("aiveera_plan_".length) as PlanId) : null);

/** The Stripe product of a plan (created on first use). Prices always come from the plans table. */
async function ensureProduct(plan: Plan) {
  try {
    return (await (await stripe()).products.retrieve(productId(plan.id))).id;
  } catch (error) {
    if (!isMissing(error)) throw error;
    return (await (await stripe()).products.create({ id: productId(plan.id), name: `AIVEERA ${plan.name}` }, { idempotencyKey: `product:${productId(plan.id)}` })).id;
  }
}

/** The organization's Stripe customer for a new checkout in `currency`. */
async function ensureCustomer(org: Organization, user: User, currency: Currency) {
  const client = await stripe();
  const existing = (await billingAccount(org.id))?.customerId;
  if (existing) {
    // the customer may belong to another Stripe account, or to test mode, when the keys were changed
    const found = await client.customers.retrieve(existing).catch((error) => { if (isMissing(error)) return null; throw error; });
    // a Stripe customer can only be billed in the currency of its first subscription or invoice
    if (found && !found.deleted && (!found.currency || found.currency === currency.toLowerCase())) return existing;
  }
  const customer = await client.customers.create(
    { name: org.name, email: org.email || user.email, metadata: { organizationId: org.id } }, { idempotencyKey: `customer:${org.id}:${existing ?? "first"}:${currency}` });
  await sqlQuery(
    `INSERT INTO billing_accounts (organization_id, customer_id) VALUES ($1, $2)
     ON CONFLICT (organization_id) DO UPDATE SET customer_id = EXCLUDED.customer_id`, [org.id, customer.id]);
  return customer.id;
}

const RETURN_PATH = "/app/settings/billing";
/** Reads the payment back from Stripe, so a purchase is applied even when its webhook is late or cannot reach this server. */
const successUrl = () => `${appUrl()}/api/billing/return?session_id={CHECKOUT_SESSION_ID}`;

/** The plan's price in USD; null or 0 when it can't be bought. */
export const planPrice = (plan: Plan, cycle: Cycle) => (cycle === "monthly" ? plan.priceMonthly : plan.priceYearly);

// ------------------------------------------------------------------------------------------- GST and coupons in Stripe
const taxRateIds = new Map<string, string>();
/** Stripe tax rates for GST (created once, found again by their metadata). */
async function stripeTaxRates(client: Stripe, rates: TaxRate[]): Promise<string[]> {
  const ids: string[] = [];
  for (const r of rates) {
    let id = taxRateIds.get(r.key);
    if (!id) {
      for await (const t of client.taxRates.list({ active: true, limit: 100 })) {
        if (t.metadata?.aiveera === r.key && !t.inclusive) { id = t.id; break; }
      }
      id ??= (await client.taxRates.create({
        display_name: r.name, percentage: r.percent, inclusive: false, country: "IN", jurisdiction: "IN", tax_type: r.name === "IGST" ? "igst" : "gst",
        description: `${r.name} ${r.percent}%`, metadata: { aiveera: r.key },
      }, { idempotencyKey: `taxrate:${r.key}` })).id;
      taxRateIds.set(r.key, id);
    }
    ids.push(id);
  }
  return ids;
}

const taxRateInfo = new Map<string, { name: string; percent: number }>();
async function taxRateLine(client: Stripe, id: string, amount: number): Promise<TaxLine> {
  let info = taxRateInfo.get(id);
  if (!info) {
    const r = await client.taxRates.retrieve(id);
    info = { name: r.display_name, percent: r.percentage };
    taxRateInfo.set(id, info);
  }
  return { name: `${info.name} ${info.percent}%`, percent: info.percent, amount };
}

/** The Stripe coupon for an AIVEERA coupon. Amounts off are fixed per currency and rate, so the id carries them. */
async function stripeCoupon(client: Stripe, c: Coupon, currency: Currency, inrPerUsd: number | null): Promise<string> {
  const minor = c.kind === "amount" ? minorUnits(c.amountOffUsd!, currency, inrPerUsd) : 0;
  const id = c.kind === "percent" ? `aiveera_${c.id}` : `aiveera_${c.id}_${currency.toLowerCase()}${minor}`;
  try {
    return (await client.coupons.retrieve(id)).id;
  } catch (error) {
    if (!isMissing(error)) throw error;
  }
  return (await client.coupons.create({
    id, name: c.code, metadata: { aiveeraCoupon: c.id },
    ...(c.kind === "percent" ? { percent_off: c.percentOff! } : { amount_off: minor, currency: currency.toLowerCase() }),
    duration: c.duration, ...(c.duration === "repeating" ? { duration_in_months: c.durationMonths! } : {}),
  }, { idempotencyKey: `coupon:${id}` })).id;
}

/** Starts, changes or cancels the organization's Stripe subscription. Returns a Stripe page to open when the customer has to act. */
export async function changePlan(org: Organization, user: User, planId: PlanId, cycle: Cycle, couponCode: string | null = null): Promise<BillingResult> {
  const db = await getDb();
  const notOffered = planChoiceError(db, org, planId);
  if (notOffered) return { error: notOffered };
  const plan = db.plans.find((p) => p.id === planId);
  if (!plan) return { error: "That plan is no longer available." };
  let account = await billingAccount(org.id);
  const price = planPrice(plan, cycle);

  if (!price) {
    if (planId !== "free") return { error: "That plan is arranged with our sales team." };
    if (!hasLiveSubscription(account)) return { error: "There is no subscription to cancel." };
    await applySubscription(await (await stripe()).subscriptions.update(account!.subscriptionId!, { cancel_at_period_end: true }));
    return { ok: true, message: "Your subscription will end after the period you have paid for." };
  }

  const config = await stripeConfig();
  const client = stripeFor(config.secret);
  const product = await ensureProduct(plan);
  const priceIn = (currency: Currency) => ({
    currency: currency.toLowerCase(), product, unit_amount: minorUnits(price, currency, config.inrPerUsd), recurring: { interval: cycle === "monthly" ? ("month" as const) : ("year" as const) },
  });
  const priced = async (currency: Currency) => {
    const p = await priceFor(org.id, { kind: "plan", planId, cycle }, price, couponCode, currency, config.inrPerUsd);
    if ("error" in p) return p;
    return { ...p, taxIds: await stripeTaxRates(client, p.rates), couponId: p.coupon ? await stripeCoupon(client, p.coupon, currency, config.inrPerUsd) : null };
  };
  if (hasLiveSubscription(account)) {
    const current = await client.subscriptions.retrieve(account!.subscriptionId!).catch((error) => { if (isMissing(error)) return null; throw error; });
    if (!current) {
      // bought with other keys (another account, or test mode): it can't be managed any more
      await sqlQuery("UPDATE billing_accounts SET subscription_status = 'canceled', updated_at = now() WHERE organization_id = $1 AND subscription_id = $2", [org.id, account!.subscriptionId]);
      account = null;
    } else try {
      // a subscription keeps the currency it started in
      const currency: Currency = current.items.data[0].price.currency === "inr" ? "INR" : "USD";
      const p = await priced(currency);
      if ("error" in p) return p;
      // the plan changes once the difference is paid; until then the change is pending
      const updated = await client.subscriptions.update(current.id, {
        items: [{ id: current.items.data[0].id, price_data: priceIn(currency), tax_rates: p.taxIds.length ? p.taxIds : "" }],
        ...(p.couponId ? { discounts: [{ coupon: p.couponId }] } : {}),
        proration_behavior: "always_invoice",
        payment_behavior: "pending_if_incomplete",
        expand: ["latest_invoice"],
      });
      const invoice = updated.latest_invoice && typeof updated.latest_invoice !== "string" ? updated.latest_invoice : null;
      if (updated.pending_update) {
        // the bank wants the customer to approve the payment (usual for Indian cards), or the card was declined
        const url = invoice?.hosted_invoice_url ?? null;
        await sqlQuery(
          "UPDATE billing_accounts SET pending_plan_id = $2, pending_cycle = $3, pending_invoice_url = $4, pending_expires_at = $5, updated_at = now() WHERE organization_id = $1",
          [org.id, planId, cycle, url, new Date(updated.pending_update.expires_at * 1000).toISOString()]);
        return url ? { ok: true, redirect: url } : { error: "The payment did not go through. Update your payment method under Manage billing and try again." };
      }
      await applySubscription(updated.cancel_at_period_end ? await client.subscriptions.update(current.id, { cancel_at_period_end: false }) : updated);
      if (invoice?.id) await recordStripeInvoice(invoice.id, user.id).catch((error) => console.error("[billing] invoice", error));
    } catch (error) {
      if (error instanceof Stripe.errors.StripeCardError) return { error: "The payment did not go through. Update your payment method under Manage billing and try again." };
      throw error;
    }
    if (current) return { ok: true, message: `You're now on the ${plan.name} plan.` };
  }
  const p = await priced(config.currency);
  if ("error" in p) return p;
  // discount codes are AIVEERA's (Admin → Coupons), so Stripe's own code box stays off
  const session = await client.checkout.sessions.create({
    mode: "subscription",
    customer: await ensureCustomer(org, user, config.currency),
    client_reference_id: org.id,
    line_items: [{ quantity: 1, price_data: priceIn(config.currency), ...(p.taxIds.length ? { tax_rates: p.taxIds } : {}) }],
    ...(p.couponId ? { discounts: [{ coupon: p.couponId }] } : {}),
    subscription_data: { metadata: { organizationId: org.id, userId: user.id } },
    metadata: { kind: "plan", organizationId: org.id, userId: user.id, planId, cycle, couponId: p.coupon?.id ?? "", discountUsd: String(p.quote.discountUsd) },
    success_url: successUrl(),
    cancel_url: `${appUrl()}${RETURN_PATH}?checkout=cancelled`,
  });
  return { ok: true, redirect: session.url ?? undefined };
}

export async function buyCredits(org: Organization, user: User, packId: string, couponCode: string | null = null): Promise<BillingResult> {
  const pack = (await getDb()).aiCreditPacks.find((p) => p.id === packId && p.active);
  if (!pack) return { error: "That top-up is no longer available." };
  const config = await stripeConfig();
  const client = stripeFor(config.secret);
  const p = await priceFor(org.id, { kind: "credits", packId }, pack.priceUsd, couponCode, config.currency, config.inrPerUsd);
  if ("error" in p) return p;
  const taxIds = await stripeTaxRates(client, p.rates);
  const couponId = p.coupon ? await stripeCoupon(client, p.coupon, config.currency, config.inrPerUsd) : null;
  const session = await client.checkout.sessions.create({
    mode: "payment",
    customer: await ensureCustomer(org, user, config.currency),
    client_reference_id: org.id,
    line_items: [{
      quantity: 1, ...(taxIds.length ? { tax_rates: taxIds } : {}),
      price_data: { currency: config.currency.toLowerCase(), unit_amount: minorUnits(pack.priceUsd, config.currency, config.inrPerUsd), product_data: { name: `${pack.name} — ${pack.credits} AI credits` } },
    }],
    ...(couponId ? { discounts: [{ coupon: couponId }] } : {}),
    metadata: {
      kind: "credits", organizationId: org.id, userId: user.id, packId: pack.id, packName: pack.name, credits: String(pack.credits), priceUsd: String(pack.priceUsd),
      couponId: p.coupon?.id ?? "", discountUsd: String(p.quote.discountUsd),
    },
    success_url: successUrl(),
    cancel_url: `${appUrl()}${RETURN_PATH}?checkout=cancelled`,
  });
  return { ok: true, redirect: session.url ?? undefined };
}

/** Stripe's hosted page for payment methods, invoices and cancellation. */
export async function portalUrl(orgId: string): Promise<string | null> {
  const account = await billingAccount(orgId);
  if (!account?.customerId) return null;
  return (await (await stripe()).billingPortal.sessions.create({ customer: account.customerId, return_url: `${appUrl()}${RETURN_PATH}` })).url;
}

/** Ends the subscription immediately (the organization is being deleted). */
export async function endSubscription(orgId: string) {
  const account = await billingAccount(orgId);
  if (!hasLiveSubscription(account)) return; // prepaid periods don't renew
  if (!(await providerConfig("stripe"))) throw new Error("This organization has a paid subscription, but Stripe is not configured on this server. Cancel it in Stripe first.");
  await (await stripe()).subscriptions.cancel(account!.subscriptionId!);
}

export const systemActor = (organizationId: string): ActorContext => ({ user: null, organizationId, client: null });

type Claim = { text: string; params: unknown[] };
/** Records a provider event with the change it causes, so a repeated delivery changes nothing. */
export const claimEvent = (event: { id: string; type: string } | null): Claim[] =>
  event ? [{ text: "INSERT INTO billing_events (id, type) VALUES ($1, $2)", params: [event.id, event.type] }] : [];

/** Records a subscription and gives the organization the plan it pays for. */
export async function applySubscription(sub: Stripe.Subscription, event: Stripe.Event | null = null) {
  const customer = typeof sub.customer === "string" ? sub.customer : sub.customer.id;
  const owner = (await sqlQuery("SELECT organization_id, subscription_id, plan_id FROM billing_accounts WHERE customer_id = $1", [customer])).rows[0];
  const orgId = (owner?.organization_id as string | undefined) ?? sub.metadata?.organizationId;
  const item = sub.items.data[0];
  const product = typeof item?.price.product === "string" ? item.price.product : item?.price.product?.id ?? "";
  const planId = planOfProduct(product);
  if (!orgId || !planId) return; // not one of ours
  // an older subscription ending must not touch the one that replaced it
  if (owner?.subscription_id && owner.subscription_id !== sub.id && !ENTITLED.has(sub.status)) return;
  const cycle: Cycle = item.price.recurring?.interval === "year" ? "yearly" : "monthly";
  await mutate((d) => {
    const o = d.organizations.find((x) => x.id === orgId);
    if (!o) return;
    d.sql.push(...claimEvent(event), {
      text: `INSERT INTO billing_accounts (organization_id, customer_id, subscription_id, subscription_status, plan_id, billing_cycle, current_period_end, cancel_at_period_end, updated_at, provider)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,now(),'stripe')
             ON CONFLICT (organization_id) DO UPDATE SET customer_id = $2, subscription_id = $3, subscription_status = $4, plan_id = $5, billing_cycle = $6,
               current_period_end = $7, cancel_at_period_end = $8, updated_at = now(), provider = 'stripe', period_start = NULL, period_value = NULL,
               pending_plan_id = CASE WHEN $9 THEN billing_accounts.pending_plan_id END, pending_cycle = CASE WHEN $9 THEN billing_accounts.pending_cycle END,
               pending_invoice_url = CASE WHEN $9 THEN billing_accounts.pending_invoice_url END, pending_expires_at = CASE WHEN $9 THEN billing_accounts.pending_expires_at END,
               next_plan_id = NULL, next_cycle = NULL, next_period_end = NULL, next_period_value = NULL, next_order_id = NULL`,
      params: [orgId, customer, sub.id, sub.status, planId, cycle, item.current_period_end ? new Date(item.current_period_end * 1000).toISOString() : null, sub.cancel_at_period_end || Boolean(sub.cancel_at), Boolean(sub.pending_update)],
    });
    const previous = { planId: o.planId, billingCycle: o.billingCycle };
    if (ENTITLED.has(sub.status)) {
      o.planId = planId;
      o.billingCycle = cycle;
    } else if (["canceled", "unpaid", "incomplete_expired"].includes(sub.status) && o.planId === (owner?.plan_id ?? planId)) {
      // only take away what the subscription gave: a plan set by an administrator stays
      o.planId = "free";
    }
    if (o.planId !== previous.planId || o.billingCycle !== previous.billingCycle) {
      o.updatedAt = new Date().toISOString();
      recordAudit(d, systemActor(orgId), {
        action: "organization.plan_changed", entityType: "organization", entityId: orgId, previousValue: previous,
        newValue: { planId: o.planId, billingCycle: o.billingCycle }, metadata: { source: "stripe", subscription: sub.id, status: sub.status },
      });
    }
  });
}

/** A credit top-up bought this month is valid until the calendar month ends. */
export const creditsExpireAt = (now = new Date()) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1)).toISOString();

/** Adds credits that were paid for: once per payment, whichever event or page reports it. `m` is the payment's metadata. */
export async function applyCreditPurchase(paymentId: string, m: Record<string, string | undefined>, source: PaymentProvider, event: { id: string; type: string } | null) {
  const orgId = m.organizationId ?? "";
  const credits = Number(m.credits);
  if (!Number.isInteger(credits) || credits <= 0) throw new Error(`Payment ${paymentId} has no credits`);
  await mutate((d) => {
    d.sql.push(...claimEvent(event));
    if (!d.organizations.some((o) => o.id === orgId)) return;
    const id = `aicp_${paymentId}`;
    if (d.aiCreditPurchases.some((p) => p.id === id)) return;
    const purchase = {
      id, organizationId: orgId, packId: d.aiCreditPacks.some((p) => p.id === m.packId) ? m.packId! : null, packName: m.packName ?? "AI credits", credits,
      priceUsd: Number(m.priceUsd) || 0, purchasedBy: d.users.some((u) => u.id === m.userId) ? m.userId! : null,
      createdAt: new Date().toISOString(), expiresAt: creditsExpireAt(),
    };
    d.aiCreditPurchases.push(purchase);
    const buyer = d.users.find((u) => u.id === m.userId);
    recordAudit(d, { ...systemActor(orgId), user: buyer ? { id: buyer.id, name: buyer.name } : null }, {
      action: "billing.ai_credits_purchased", entityType: "organization", entityId: orgId,
      newValue: { pack: purchase.packName, credits, priceUsd: purchase.priceUsd, expiresAt: purchase.expiresAt }, metadata: { source, checkout: paymentId },
    });
  });
}

/** Adds credits without a charge (sandbox mode). */
export async function addSandboxCredits(org: Organization, user: User, packId: string, ctx: ActorContext): Promise<BillingResult> {
  return mutate((d): BillingResult => {
    const pack = d.aiCreditPacks.find((p) => p.id === packId && p.active);
    if (!pack) return { error: "That top-up is no longer available." };
    const expiresAt = creditsExpireAt();
    d.aiCreditPurchases.push({
      id: newId("aicp"), organizationId: org.id, packId: pack.id, packName: pack.name, credits: pack.credits, priceUsd: pack.priceUsd,
      purchasedBy: user.id, createdAt: new Date().toISOString(), expiresAt,
    });
    recordAudit(d, ctx, {
      action: "billing.ai_credits_purchased", entityType: "organization", entityId: org.id,
      newValue: { pack: pack.name, credits: pack.credits, priceUsd: pack.priceUsd, expiresAt }, metadata: { source: "sandbox" },
    });
    return { ok: true, message: `${pack.credits.toLocaleString("en-US")} AI credits added — valid until the end of this month.` };
  });
}

/** Verifies a webhook's signature. Throws when it isn't from Stripe. */
export async function readEvent(payload: string, signature: string): Promise<Stripe.Event> {
  const config = await stripeConfig();
  if (!config.webhookSecret) throw new Error("The Stripe webhook secret is not set.");
  return stripeFor(config.secret).webhooks.constructEvent(payload, signature, config.webhookSecret);
}

/** Applies a finished checkout: credits, or the plan of its subscription. */
async function applySession(session: Stripe.Checkout.Session, event: Stripe.Event | null) {
  if (session.metadata?.kind === "credits") {
    if (session.payment_status !== "paid") return;
    await applyCreditPurchase(session.id, session.metadata, "stripe", event);
    await recordStripeCredits(session.id).catch((error) => console.error("[billing] credits transaction", error));
  } else if (session.metadata?.kind === "plan" && session.subscription) {
    const id = typeof session.subscription === "string" ? session.subscription : session.subscription.id;
    await applySubscription(await (await stripe()).subscriptions.retrieve(id), event);
    if (session.invoice) await recordStripeInvoice(typeof session.invoice === "string" ? session.invoice : session.invoice.id, session.metadata.userId).catch((error) => console.error("[billing] invoice", error));
  }
}

// ------------------------------------------------------------------------------------------- transactions
const major = (minor: number | null | undefined) => (minor ?? 0) / 100;
const currencyOf = (c: string): Currency => (c.toLowerCase() === "inr" ? "INR" : "USD");
const paymentIntentId = (pi: string | Stripe.PaymentIntent | null | undefined) => (pi ? (typeof pi === "string" ? pi : pi.id) : null);

function mergeTaxLines(lines: TaxLine[]): TaxLine[] {
  const by = new Map<string, TaxLine>();
  for (const l of lines) {
    const seen = by.get(l.name);
    if (seen) seen.amount = Math.round((seen.amount + l.amount) * 100) / 100;
    else by.set(l.name, { ...l });
  }
  return [...by.values()];
}

async function couponOfDiscounts(discounts: Array<string | Stripe.Discount | Stripe.DeletedDiscount>): Promise<{ id: string; code: string } | null> {
  for (const d of discounts) {
    if (typeof d === "string") continue;
    const coupon = d.source?.coupon;
    const id = coupon && typeof coupon !== "string" ? coupon.metadata?.aiveeraCoupon : null;
    if (id) {
      const row = (await sqlQuery("SELECT code FROM coupons WHERE id = $1", [id])).rows[0];
      return { id, code: row?.code ?? (coupon as Stripe.Coupon).name ?? "" };
    }
  }
  return null;
}

/** Records a paid subscription invoice (first payment, renewal or plan change) once. */
export async function recordStripeInvoice(invoiceId: string, userId: string | null = null): Promise<Transaction | null> {
  const client = await stripe();
  const inv = await client.invoices.retrieve(invoiceId, { expand: ["discounts.source.coupon"] });
  if (inv.status !== "paid" || inv.total <= 0) return null;
  const customer = typeof inv.customer === "string" ? inv.customer : inv.customer?.id;
  const meta = inv.parent?.subscription_details?.metadata ?? {};
  const owner = customer ? (await sqlQuery("SELECT organization_id FROM billing_accounts WHERE customer_id = $1", [customer])).rows[0] : null;
  const orgId = (owner?.organization_id as string | undefined) ?? meta.organizationId;
  const line = inv.lines.data.map((l) => ({ l, planId: planOfProduct(l.pricing?.price_details?.product ?? "") })).find((x) => x.planId && x.l.amount > 0);
  if (!orgId || !line) return null; // not one of ours
  const plan = (await getDb()).plans.find((p) => p.id === line.planId);
  const cycle: Cycle = line.l.period.end - line.l.period.start > 200 * 86400 ? "yearly" : "monthly";
  const name = `AIVEERA ${plan?.name ?? line.planId} (${cycle})`;
  const description = inv.billing_reason === "subscription_cycle" ? `Renewal: ${name}` : inv.billing_reason === "subscription_update" ? `Plan change: ${name}` : name;
  const taxLines = mergeTaxLines(await Promise.all((inv.total_taxes ?? []).map((t) =>
    t.tax_rate_details ? taxRateLine(client, t.tax_rate_details.tax_rate, major(t.amount)) : Promise.resolve({ name: "Tax", percent: 0, amount: major(t.amount) }))));
  const coupon = await couponOfDiscounts(inv.discounts ?? []);
  const payment = (await client.invoicePayments.list({ invoice: inv.id!, limit: 5 })).data.find((x) => x.status === "paid");
  const discountUsd = Number(meta.discountUsd ?? 0);
  const tx = await recordTransaction({
    organizationId: orgId, provider: "stripe", providerRef: inv.id!, paymentRef: paymentIntentId(payment?.payment.payment_intent), kind: "plan", description,
    planId: line.planId, cycle, currency: currencyOf(inv.currency), subtotal: major(inv.subtotal),
    discount: major((inv.total_discount_amounts ?? []).reduce((sum, d) => sum + d.amount, 0)), taxLines, total: major(inv.total),
    couponCode: coupon?.code ?? null, providerInvoiceUrl: inv.hosted_invoice_url ?? null, createdBy: userId ?? meta.userId ?? null,
  });
  // a code counts once when it is first used, not again at every renewal it keeps discounting
  if (tx && coupon && inv.billing_reason !== "subscription_cycle") {
    await mutate((d) => { d.sql.push(redemptionSql(coupon.id, orgId, "stripe", inv.id!, discountUsd)); });
  }
  return tx;
}

/** Records a paid credit top-up checkout once. */
async function recordStripeCredits(sessionId: string): Promise<Transaction | null> {
  const client = await stripe();
  const s = await client.checkout.sessions.retrieve(sessionId, { expand: ["total_details.breakdown.taxes.rate"] });
  const m = s.metadata ?? {};
  if (s.payment_status !== "paid" || m.kind !== "credits" || !m.organizationId) return null;
  const taxLines = mergeTaxLines((s.total_details?.breakdown?.taxes ?? []).map((t) => ({ name: `${t.rate.display_name} ${t.rate.percentage}%`, percent: t.rate.percentage, amount: major(t.amount) })));
  const coupon = m.couponId ? (await sqlQuery("SELECT id, code FROM coupons WHERE id = $1", [m.couponId])).rows[0] : null;
  const tx = await recordTransaction({
    organizationId: m.organizationId, provider: "stripe", providerRef: s.id, paymentRef: paymentIntentId(s.payment_intent), kind: "credits",
    description: `${m.packName ?? "AI credits"} — ${Number(m.credits).toLocaleString("en-US")} AI credits`, credits: Number(m.credits) || null,
    currency: currencyOf(s.currency ?? "usd"), subtotal: major(s.amount_subtotal), discount: major(s.total_details?.amount_discount), taxLines,
    total: major(s.amount_total), couponCode: coupon?.code ?? null, createdBy: m.userId ?? null,
  });
  if (tx && coupon) await mutate((d) => { d.sql.push(redemptionSql(coupon.id, m.organizationId!, "stripe", s.id, Number(m.discountUsd ?? 0))); });
  return tx;
}

const lastSync = new Map<string, number>();
/**
 * Reads the organization's recent paid invoices and its waiting plan change back from Stripe, so the transactions
 * page is complete and a change approved on Stripe's page shows up even without webhooks. At most once a minute.
 */
export async function syncStripeAccount(orgId: string, force = false): Promise<void> {
  if (!force && Date.now() - (lastSync.get(orgId) ?? 0) < 60_000) return;
  lastSync.set(orgId, Date.now());
  const a = await billingAccount(orgId);
  if (!a?.customerId || !(await providerConfig("stripe"))) return;
  const client = await stripe();
  try {
    if (a.pending && a.subscriptionId) await applySubscription(await client.subscriptions.retrieve(a.subscriptionId));
    const invoices = (await client.invoices.list({ customer: a.customerId, status: "paid", limit: 12 })).data;
    const known = new Set((await sqlQuery("SELECT provider_ref FROM billing_transactions WHERE provider = 'stripe' AND provider_ref = ANY($1)", [invoices.map((i) => i.id)])).rows.map((r) => r.provider_ref));
    for (const inv of invoices) if (inv.id && !known.has(inv.id)) await recordStripeInvoice(inv.id);
    // credit top-ups have no invoice: pick up paid checkouts whose return or webhook never arrived
    const sessions = (await client.checkout.sessions.list({ customer: a.customerId, status: "complete", limit: 12 })).data
      .filter((x) => x.metadata?.kind === "credits" && x.metadata.organizationId === orgId && x.payment_status === "paid");
    const recorded = new Set((await sqlQuery("SELECT provider_ref FROM billing_transactions WHERE provider = 'stripe' AND provider_ref = ANY($1)", [sessions.map((x) => x.id)])).rows.map((r) => r.provider_ref));
    for (const x of sessions) if (!recorded.has(x.id)) await applySession(x, null);
  } catch (error) {
    if (!isMissing(error)) console.error("[billing] sync", error);
  }
}

/** Records the refunds of a charge (each once) and takes back credits that were fully refunded. */
async function applyStripeRefunds(charge: Stripe.Charge, createdBy: string | null = null) {
  const pi = paymentIntentId(charge.payment_intent);
  const tx = pi ? await transactionByPayment("stripe", pi) : null;
  if (!tx) return;
  for await (const r of (await stripe()).refunds.list({ charge: charge.id, limit: 100 })) {
    if (r.status !== "succeeded" && r.status !== "pending") continue;
    const { created, full } = await recordRefund(tx, r.id, major(r.amount), createdBy);
    if (created && full) await removeCreditsOf(tx, "refunded");
  }
}

async function applyStripeDispute(dispute: Stripe.Dispute) {
  const pi = paymentIntentId(dispute.payment_intent);
  const tx = pi ? await transactionByPayment("stripe", pi) : null;
  if (!tx) return;
  const state = dispute.status === "won" ? "won" : dispute.status === "lost" ? "lost" : "open";
  await setDisputeStatus(tx, state);
  if (state === "lost") await removeCreditsOf(tx, "dispute lost");
}

/** Refunds (part of) a Stripe payment from Admin → Transactions; optionally ends the subscription it paid for now. */
export async function refundStripe(tx: Transaction, amount: number, endPlan: boolean, adminId: string): Promise<void> {
  if (!tx.paymentRef) throw new Error("This payment has no Stripe payment to refund.");
  const client = await stripe();
  const refund = await client.refunds.create({ payment_intent: tx.paymentRef, amount: Math.round(amount * 100), metadata: { transaction: tx.id } }, { idempotencyKey: `refund:${tx.id}:${tx.refunded}:${amount}` });
  const { full } = await recordRefund(tx, refund.id, major(refund.amount), adminId);
  if (full) await removeCreditsOf(tx, "refunded");
  if (endPlan && tx.kind === "plan") {
    const a = await billingAccount(tx.organizationId);
    if (hasLiveSubscription(a)) await applySubscription(await client.subscriptions.cancel(a!.subscriptionId!));
  }
}

/** The customer came back from Stripe Checkout. Only a checkout of their own organization is applied. */
export async function applyReturn(sessionId: string, orgId: string): Promise<boolean> {
  const session = await (await stripe()).checkout.sessions.retrieve(sessionId);
  if (session.metadata?.organizationId !== orgId || session.status !== "complete") return false;
  await applySession(session, null);
  return true;
}

const noteEvent = (event: { id: string; type: string }) => sqlQuery("INSERT INTO billing_events (id, type) VALUES ($1, $2) ON CONFLICT DO NOTHING", [event.id, event.type]);

/** Two servers got the same delivery: the other one applied it. */
export const alreadyApplied = (error: unknown) => {
  const e = error as { code?: string; table?: string };
  return e.code === "23505" && e.table === "billing_events";
};

/** Applies an event once. Returns false when it had already been applied. */
export async function handleEvent(event: Stripe.Event): Promise<boolean> {
  if ((await sqlQuery("SELECT 1 FROM billing_events WHERE id = $1", [event.id])).rowCount) return false;
  try {
    switch (event.type) {
      case "checkout.session.completed":
      case "checkout.session.async_payment_succeeded":
        await applySession(event.data.object, event);
        break;
      case "customer.subscription.created":
      case "customer.subscription.updated":
      case "customer.subscription.deleted":
      case "customer.subscription.paused":
      case "customer.subscription.resumed":
        // events can arrive out of order, so the current state is read back from Stripe
        await applySubscription(await (await stripe()).subscriptions.retrieve(event.data.object.id), event);
        break;
      // the handlers below are safe to repeat (each record is kept once), so the event is only noted afterwards
      case "invoice.paid":
        if (event.data.object.id) await recordStripeInvoice(event.data.object.id);
        await noteEvent(event);
        break;
      case "charge.refunded":
        await applyStripeRefunds(await (await stripe()).charges.retrieve(event.data.object.id));
        await noteEvent(event);
        break;
      case "charge.dispute.created":
      case "charge.dispute.updated":
      case "charge.dispute.closed":
        await applyStripeDispute(await (await stripe()).disputes.retrieve(event.data.object.id));
        await noteEvent(event);
        break;
    }
  } catch (error) {
    if (alreadyApplied(error)) return false;
    throw error;
  }
  return true;
}
