import { newId } from "@/lib/crypto";
import { sqlQuery } from "@/lib/db/postgres";
import { getDb, mutate } from "@/lib/db/store";
import { recordAudit, type ActorContext } from "@/lib/services/audit";
import { queueEmail } from "@/lib/services/mail";
import { minorUnits, type Currency } from "@/lib/services/payments";
export { effectiveRate, RATE_MAX_AGE_HOURS } from "@/lib/services/payments";
import type { Database, Organization } from "@/lib/types";
import { appUrl, formatMoney } from "@/lib/utils";

/**
 * What every payment is made of and what it leaves behind:
 *  - GST (Admin → Payments): added on top for customers in India. CGST + SGST when the customer is in the seller's
 *    state (or gave no state), IGST otherwise. Customers outside India pay no GST (export of services).
 *  - Coupons (Admin → Coupons): codes that work with Stripe and Razorpay; usage is counted here.
 *  - Transactions: every payment and refund, numbered as invoices / credit notes per financial year.
 */

export class BillingInputError extends Error {}

const round2 = (n: number) => Math.round(n * 100) / 100;

// ------------------------------------------------------------------------------------------- settings
export interface BillingSettings {
  gstEnabled: boolean;
  gstRate: number;
  sellerName: string;
  sellerGstin: string;
  sellerAddress: string;
  sellerState: string;
  invoicePrefix: string;
  rateAuto: boolean;
  rateMargin: number;
  rateAutoValue: number | null;
  rateAutoAt: string | null;
}

export const DEFAULT_BILLING_SETTINGS: BillingSettings = {
  gstEnabled: false, gstRate: 18, sellerName: "", sellerGstin: "", sellerAddress: "", sellerState: "", invoicePrefix: "AIV",
  rateAuto: false, rateMargin: 0, rateAutoValue: null, rateAutoAt: null,
};

export async function billingSettings(): Promise<BillingSettings> {
  const r = (await sqlQuery("SELECT * FROM billing_settings")).rows[0];
  if (!r) return DEFAULT_BILLING_SETTINGS;
  return {
    gstEnabled: r.gst_enabled, gstRate: Number(r.gst_rate), sellerName: r.seller_name, sellerGstin: r.seller_gstin, sellerAddress: r.seller_address,
    sellerState: r.seller_state, invoicePrefix: r.invoice_prefix, rateAuto: r.rate_auto, rateMargin: Number(r.rate_margin),
    rateAutoValue: r.rate_auto_value === null ? null : Number(r.rate_auto_value), rateAutoAt: r.rate_auto_at ? new Date(r.rate_auto_at).toISOString() : null,
  };
}

/** GSTIN: 2-digit state code, PAN, entity number, Z, check character. */
export const GSTIN_PATTERN = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][0-9A-Z]Z[0-9A-Z]$/;

/** Indian states and union territories by GST state code. */
export const GST_STATES: Record<string, string> = {
  "01": "Jammu and Kashmir", "02": "Himachal Pradesh", "03": "Punjab", "04": "Chandigarh", "05": "Uttarakhand", "06": "Haryana", "07": "Delhi",
  "08": "Rajasthan", "09": "Uttar Pradesh", "10": "Bihar", "11": "Sikkim", "12": "Arunachal Pradesh", "13": "Nagaland", "14": "Manipur", "15": "Mizoram",
  "16": "Tripura", "17": "Meghalaya", "18": "Assam", "19": "West Bengal", "20": "Jharkhand", "21": "Odisha", "22": "Chhattisgarh", "23": "Madhya Pradesh",
  "24": "Gujarat", "26": "Dadra and Nagar Haveli and Daman and Diu", "27": "Maharashtra", "29": "Karnataka", "30": "Goa", "31": "Lakshadweep",
  "32": "Kerala", "33": "Tamil Nadu", "34": "Puducherry", "35": "Andaman and Nicobar Islands", "36": "Telangana", "37": "Andhra Pradesh", "38": "Ladakh",
};

export type BillingSettingsInput = Pick<BillingSettings, "gstEnabled" | "gstRate" | "sellerName" | "sellerGstin" | "sellerAddress" | "sellerState" | "invoicePrefix" | "rateAuto" | "rateMargin">;

export async function saveBillingSettings(input: BillingSettingsInput, ctx: ActorContext, userId: string): Promise<void> {
  const gstin = input.sellerGstin.trim().toUpperCase();
  if (gstin && !GSTIN_PATTERN.test(gstin)) throw new BillingInputError("That doesn't look like a GSTIN (15 characters, e.g. 24ABCDE1234F1Z5).");
  if (input.sellerState && !GST_STATES[input.sellerState]) throw new BillingInputError("Choose the state you are registered in.");
  if (gstin && input.sellerState && gstin.slice(0, 2) !== input.sellerState) throw new BillingInputError("The GSTIN starts with a different state code than the state chosen.");
  if (input.gstEnabled && (!gstin || !input.sellerName.trim() || !input.sellerState)) throw new BillingInputError("To charge GST, enter your legal name, GSTIN and state.");
  if (!(input.gstRate >= 0 && input.gstRate < 100)) throw new BillingInputError("Enter a GST rate between 0 and 99.");
  if (!(input.rateMargin >= 0 && input.rateMargin <= 20)) throw new BillingInputError("Enter a margin between 0 and 20%.");
  const prefix = input.invoicePrefix.trim().toUpperCase() || "AIV";
  if (!/^[A-Z0-9-]{1,10}$/.test(prefix)) throw new BillingInputError("The invoice prefix can have up to 10 letters, digits and dashes.");
  const before = await billingSettings();
  const after = { ...input, sellerGstin: gstin, sellerName: input.sellerName.trim(), sellerAddress: input.sellerAddress.trim(), invoicePrefix: prefix };
  await mutate((d) => {
    d.sql.push({
      text: `INSERT INTO billing_settings (id, gst_enabled, gst_rate, seller_name, seller_gstin, seller_address, seller_state, invoice_prefix, rate_auto, rate_margin, updated_at, updated_by)
             VALUES (true,$1,$2,$3,$4,$5,$6,$7,$8,$9,now(),$10)
             ON CONFLICT (id) DO UPDATE SET gst_enabled = $1, gst_rate = $2, seller_name = $3, seller_gstin = $4, seller_address = $5, seller_state = $6,
               invoice_prefix = $7, rate_auto = $8, rate_margin = $9, updated_at = now(), updated_by = $10`,
      params: [after.gstEnabled, after.gstRate, after.sellerName, after.sellerGstin, after.sellerAddress, after.sellerState, after.invoicePrefix, after.rateAuto, after.rateMargin, userId],
    });
    const pick = (s: BillingSettingsInput) => ({ gstEnabled: s.gstEnabled, gstRate: s.gstRate, sellerName: s.sellerName, sellerGstin: s.sellerGstin, sellerState: s.sellerState, invoicePrefix: s.invoicePrefix, rateAuto: s.rateAuto, rateMargin: s.rateMargin });
    recordAudit(d, ctx, { action: "settings.billing_saved", entityType: "billing_settings", entityId: null, previousValue: pick(before), newValue: pick(after) });
  });
}

// ------------------------------------------------------------------------------------------- automatic rupee rate
/** Fetches today's USD → INR rate (European Central Bank reference rate, no key needed). */
export async function refreshInrRate(fetcher: typeof fetch = fetch): Promise<number | null> {
  const s = await billingSettings();
  if (!s.rateAuto) return null;
  const res = await fetcher("https://api.frankfurter.app/latest?from=USD&to=INR", { signal: AbortSignal.timeout(15_000), cache: "no-store" });
  if (!res.ok) throw new Error(`The exchange rate service answered ${res.status}`);
  const rate = Number(((await res.json()) as { rates?: { INR?: number } }).rates?.INR);
  if (!(rate > 10 && rate < 1000)) throw new Error("The exchange rate service sent an unexpected rate");
  await sqlQuery("UPDATE billing_settings SET rate_auto_value = $1, rate_auto_at = now()", [rate]);
  return rate;
}

// ------------------------------------------------------------------------------------------- organization invoice details
export interface BillingProfile {
  legalName: string;
  gstin: string;
  address: string;
  state: string;
  country: string;
  email: string;
}

export async function billingProfile(orgId: string): Promise<BillingProfile | null> {
  const r = (await sqlQuery("SELECT * FROM billing_profiles WHERE organization_id = $1", [orgId])).rows[0];
  return r ? { legalName: r.legal_name, gstin: r.gstin, address: r.address, state: r.state, country: r.country, email: r.email } : null;
}

export async function saveBillingProfile(orgId: string, input: BillingProfile, ctx: ActorContext): Promise<void> {
  const p = {
    legalName: input.legalName.trim().slice(0, 200), gstin: input.gstin.trim().toUpperCase(), address: input.address.trim().slice(0, 500),
    state: input.state, country: (input.country || "IN").toUpperCase(), email: input.email.trim().toLowerCase().slice(0, 200),
  };
  if (!/^[A-Z]{2}$/.test(p.country)) throw new BillingInputError("Choose your country.");
  if (p.country === "IN" && p.state && !GST_STATES[p.state]) throw new BillingInputError("Choose your state.");
  if (p.country !== "IN") { p.state = ""; p.gstin = ""; }
  if (p.gstin && !GSTIN_PATTERN.test(p.gstin)) throw new BillingInputError("That doesn't look like a GSTIN (15 characters, e.g. 24ABCDE1234F1Z5).");
  if (p.gstin && p.state && p.gstin.slice(0, 2) !== p.state) throw new BillingInputError("The GSTIN starts with a different state code than the state chosen.");
  if (p.gstin && !p.state) p.state = p.gstin.slice(0, 2);
  if (p.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(p.email)) throw new BillingInputError("Enter a valid email address for invoices.");
  await mutate((d) => {
    d.sql.push({
      text: `INSERT INTO billing_profiles (organization_id, legal_name, gstin, address, state, country, email, updated_at) VALUES ($1,$2,$3,$4,$5,$6,$7,now())
             ON CONFLICT (organization_id) DO UPDATE SET legal_name = $2, gstin = $3, address = $4, state = $5, country = $6, email = $7, updated_at = now()`,
      params: [orgId, p.legalName, p.gstin, p.address, p.state, p.country, p.email],
    });
    recordAudit(d, ctx, { action: "billing.profile_saved", entityType: "organization", entityId: orgId, newValue: { legalName: p.legalName, gstin: p.gstin, state: p.state, country: p.country } });
  });
}

// ------------------------------------------------------------------------------------------- tax
export interface TaxRate {
  /** stable key, e.g. cgst-9 */
  key: string;
  name: string;
  percent: number;
}
export interface TaxLine { name: string; percent: number; amount: number }

/** The GST a customer pays, as separate rates; none when GST is off or the customer is outside India. */
export function taxRates(s: Pick<BillingSettings, "gstEnabled" | "gstRate" | "sellerState">, profile: Pick<BillingProfile, "country" | "state"> | null): TaxRate[] {
  if (!s.gstEnabled || !(s.gstRate > 0)) return [];
  if (profile && profile.country !== "IN") return [];
  const intraState = !profile?.state || profile.state === s.sellerState;
  if (!intraState) return [{ key: `igst-${s.gstRate}`, name: "IGST", percent: s.gstRate }];
  const half = s.gstRate / 2;
  return [{ key: `cgst-${half}`, name: "CGST", percent: half }, { key: `sgst-${half}`, name: "SGST", percent: half }];
}

// ------------------------------------------------------------------------------------------- coupons
export interface Coupon {
  id: string;
  code: string;
  description: string;
  kind: "percent" | "amount";
  percentOff: number | null;
  amountOffUsd: number | null;
  appliesTo: "all" | "plans" | "credits";
  planIds: string[];
  cycles: string[];
  duration: "once" | "repeating" | "forever";
  durationMonths: number | null;
  startsAt: string | null;
  expiresAt: string | null;
  maxRedemptions: number | null;
  perOrgLimit: number;
  active: boolean;
  createdAt: string;
  /** times used */
  redemptions: number;
}

const toCoupon = (r: Record<string, unknown>): Coupon => ({
  id: r.id as string, code: r.code as string, description: r.description as string, kind: r.kind as Coupon["kind"],
  percentOff: r.percent_off === null ? null : Number(r.percent_off), amountOffUsd: r.amount_off_usd === null ? null : Number(r.amount_off_usd),
  appliesTo: r.applies_to as Coupon["appliesTo"], planIds: (r.plan_ids as string[]) ?? [], cycles: (r.cycles as string[]) ?? [],
  duration: r.duration as Coupon["duration"], durationMonths: r.duration_months === null ? null : Number(r.duration_months),
  startsAt: r.starts_at ? new Date(r.starts_at as string).toISOString() : null, expiresAt: r.expires_at ? new Date(r.expires_at as string).toISOString() : null,
  maxRedemptions: r.max_redemptions === null ? null : Number(r.max_redemptions), perOrgLimit: Number(r.per_org_limit), active: Boolean(r.active),
  createdAt: new Date(r.created_at as string).toISOString(), redemptions: Number(r.redemptions ?? 0),
});

const COUPON_SELECT = "SELECT c.*, (SELECT count(*) FROM coupon_redemptions x WHERE x.coupon_id = c.id) AS redemptions FROM coupons c";

export async function listCoupons(): Promise<Coupon[]> {
  return (await sqlQuery(`${COUPON_SELECT} WHERE c.deleted_at IS NULL ORDER BY c.created_at DESC`)).rows.map(toCoupon);
}

export async function couponById(id: string): Promise<Coupon | null> {
  const r = (await sqlQuery(`${COUPON_SELECT} WHERE c.id = $1 AND c.deleted_at IS NULL`, [id])).rows[0];
  return r ? toCoupon(r) : null;
}

export type CouponInput = Omit<Coupon, "id" | "createdAt" | "redemptions" | "active">;

export const normalizeCode = (code: string) => code.trim().toUpperCase().replace(/\s+/g, "");

export async function createCoupon(input: CouponInput, ctx: ActorContext, userId: string): Promise<string> {
  const c = { ...input, code: normalizeCode(input.code), description: input.description.trim().slice(0, 200) };
  if (!/^[A-Z0-9_-]{3,32}$/.test(c.code)) throw new BillingInputError("Use 3 to 32 letters, digits, dashes or underscores for the code.");
  if (c.kind === "percent" && !(c.percentOff && c.percentOff > 0 && c.percentOff <= 100)) throw new BillingInputError("Enter a discount between 1 and 100%.");
  if (c.kind === "amount" && !(c.amountOffUsd && c.amountOffUsd > 0)) throw new BillingInputError("Enter the discount amount in US dollars.");
  if (c.duration === "repeating" && !(c.durationMonths && c.durationMonths >= 1 && c.durationMonths <= 36)) throw new BillingInputError("Enter for how many months the discount applies (1 to 36).");
  if (c.startsAt && c.expiresAt && c.expiresAt <= c.startsAt) throw new BillingInputError("The end date must be after the start date.");
  if (c.maxRedemptions !== null && !(c.maxRedemptions >= 1)) throw new BillingInputError("Enter how many times the code can be used, or leave it empty.");
  if (!(c.perOrgLimit >= 1)) throw new BillingInputError("Each organization must be able to use the code at least once.");
  if ((await sqlQuery("SELECT 1 FROM coupons WHERE code = $1 AND deleted_at IS NULL", [c.code])).rowCount) throw new BillingInputError("A coupon with this code already exists.");
  const id = newId("cpn");
  await mutate((d) => {
    d.sql.push({
      text: `INSERT INTO coupons (id, code, description, kind, percent_off, amount_off_usd, applies_to, plan_ids, cycles, duration, duration_months, starts_at, expires_at, max_redemptions, per_org_limit, created_by)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)`,
      params: [id, c.code, c.description, c.kind, c.kind === "percent" ? c.percentOff : null, c.kind === "amount" ? c.amountOffUsd : null, c.appliesTo,
        c.appliesTo === "credits" ? [] : c.planIds, c.appliesTo === "credits" ? [] : c.cycles, c.duration, c.duration === "repeating" ? c.durationMonths : null,
        c.startsAt, c.expiresAt, c.maxRedemptions, c.perOrgLimit, userId],
    });
    recordAudit(d, ctx, { action: "billing.coupon_created", entityType: "coupon", entityId: id, newValue: { code: c.code, kind: c.kind, percentOff: c.percentOff, amountOffUsd: c.amountOffUsd, appliesTo: c.appliesTo, duration: c.duration } });
  });
  return id;
}

export async function setCouponActive(id: string, active: boolean, ctx: ActorContext): Promise<void> {
  const c = await couponById(id);
  if (!c) throw new BillingInputError("That coupon no longer exists.");
  await mutate((d) => {
    d.sql.push({ text: "UPDATE coupons SET active = $2, updated_at = now() WHERE id = $1 AND deleted_at IS NULL", params: [id, active] });
    recordAudit(d, ctx, { action: active ? "billing.coupon_enabled" : "billing.coupon_disabled", entityType: "coupon", entityId: id, newValue: { code: c.code } });
  });
}

export async function deleteCoupon(id: string, ctx: ActorContext): Promise<void> {
  const c = await couponById(id);
  if (!c) return;
  if (c.redemptions) throw new BillingInputError("This code has been used, so it can only be turned off.");
  await mutate((d) => {
    d.sql.push({ text: "UPDATE coupons SET deleted_at = now(), active = false, updated_at = now() WHERE id = $1 AND deleted_at IS NULL", params: [id] });
    recordAudit(d, ctx, { action: "billing.coupon_deleted", entityType: "coupon", entityId: id, previousValue: { code: c.code } });
  });
}

export type CouponTarget = { kind: "plan"; planId: string; cycle: "monthly" | "yearly" } | { kind: "credits"; packId: string };

/** Finds a code the organization may use for this purchase. */
export async function checkCoupon(code: string, orgId: string, target: CouponTarget | null, now = new Date()): Promise<{ coupon: Coupon } | { error: string }> {
  const r = (await sqlQuery(`${COUPON_SELECT} WHERE c.code = $1 AND c.deleted_at IS NULL`, [normalizeCode(code)])).rows[0];
  const c = r ? toCoupon(r) : null;
  const nowIso = now.toISOString();
  if (!c || !c.active || (c.startsAt && c.startsAt > nowIso)) return { error: "This code isn't valid." };
  if (c.expiresAt && c.expiresAt <= nowIso) return { error: "This code has expired." };
  if (c.maxRedemptions !== null && c.redemptions >= c.maxRedemptions) return { error: "This code has been used up." };
  if (!target) {
    // checked without a purchase: only whether the code can be used at all
  } else if (target.kind === "plan") {
    if (c.appliesTo === "credits") return { error: "This code is for AI credit top-ups." };
    if (c.planIds.length && !c.planIds.includes(target.planId)) return { error: "This code isn't valid for this plan." };
    if (c.cycles.length && !c.cycles.includes(target.cycle)) return { error: target.cycle === "yearly" ? "This code is for monthly billing." : "This code is for yearly billing." };
  } else if (c.appliesTo === "plans") return { error: "This code is for plans only." };
  const used = Number((await sqlQuery("SELECT count(*) AS n FROM coupon_redemptions WHERE coupon_id = $1 AND organization_id = $2", [c.id, orgId])).rows[0].n);
  if (used >= c.perOrgLimit) return { error: "Your organization has already used this code." };
  return { coupon: c };
}

/** The discount a coupon gives on a USD price. */
export function couponDiscountUsd(c: Pick<Coupon, "kind" | "percentOff" | "amountOffUsd">, usd: number): number {
  return c.kind === "percent" ? round2((usd * (c.percentOff ?? 0)) / 100) : Math.min(usd, c.amountOffUsd ?? 0);
}

/** Records that a code was used for a payment (once per payment). Inside mutate. */
export function redemptionSql(couponId: string, orgId: string, provider: string, paymentRef: string, discountUsd: number) {
  return {
    text: `INSERT INTO coupon_redemptions (id, coupon_id, organization_id, provider, payment_ref, discount_usd)
           SELECT $1, $2, $3, $4, $5, $6 WHERE EXISTS (SELECT 1 FROM coupons WHERE id = $2) ON CONFLICT (coupon_id, payment_ref) DO NOTHING`,
    params: [newId("cpr"), couponId, orgId, provider, paymentRef, discountUsd],
  };
}

export const couponLabel = (c: Pick<Coupon, "kind" | "percentOff" | "amountOffUsd" | "duration" | "durationMonths">) => {
  const off = c.kind === "percent" ? `${c.percentOff}% off` : `$${c.amountOffUsd} off`;
  return c.duration === "forever" ? `${off}, every payment` : c.duration === "repeating" ? `${off} for ${c.durationMonths} month${c.durationMonths === 1 ? "" : "s"}` : off;
};

// ------------------------------------------------------------------------------------------- quote
export interface Quote {
  currency: Currency;
  /** in the currency, two decimals */
  subtotal: number;
  discount: number;
  /** unused time of the current plan (Razorpay) */
  credit: number;
  taxLines: TaxLine[];
  tax: number;
  total: number;
  couponCode: string | null;
  couponId: string | null;
  discountUsd: number;
  /** when the plan bought starts, if not now (a renewal, or a move to a cheaper plan) */
  startsAt?: string | null;
}

/** What a customer pays, worked out the way the provider is charged: amounts converted first, then tax on what is left. */
export function buildQuote(input: { usd: number; discountUsd?: number; creditUsd?: number; currency: Currency; inrPerUsd: number | null; rates: TaxRate[]; coupon?: Pick<Coupon, "id" | "code"> | null }): Quote {
  const unit = (usd: number) => minorUnits(usd, input.currency, input.inrPerUsd) / 100;
  const subtotal = unit(input.usd);
  const discount = Math.min(subtotal, unit(input.discountUsd ?? 0));
  const credit = Math.min(subtotal - discount, unit(input.creditUsd ?? 0));
  const net = round2(subtotal - discount - credit);
  const taxLines = input.rates.map((r) => ({ name: `${r.name} ${r.percent}%`, percent: r.percent, amount: round2((net * r.percent) / 100) }));
  const tax = round2(taxLines.reduce((s, l) => s + l.amount, 0));
  return {
    currency: input.currency, subtotal, discount, credit, taxLines, tax, total: round2(net + tax),
    couponCode: input.coupon?.code ?? null, couponId: input.coupon?.id ?? null, discountUsd: input.discountUsd ?? 0,
  };
}

// ------------------------------------------------------------------------------------------- transactions
export interface Party { name: string; gstin: string; address: string; state: string; country: string; email: string }

export interface Transaction {
  id: string;
  organizationId: string;
  provider: "stripe" | "razorpay" | "sandbox" | "manual";
  providerRef: string;
  paymentRef: string | null;
  kind: "plan" | "credits" | "refund";
  description: string;
  planId: string | null;
  cycle: string | null;
  credits: number | null;
  currency: Currency;
  subtotal: number;
  discount: number;
  tax: number;
  total: number;
  taxLines: TaxLine[];
  couponCode: string | null;
  status: "paid" | "refunded" | "partially_refunded" | "disputed" | "dispute_lost";
  refunded: number;
  refundOf: string | null;
  invoiceNumber: string | null;
  providerInvoiceUrl: string | null;
  buyer: Party;
  seller: Party;
  createdBy: string | null;
  createdAt: string;
}

const toTransaction = (r: Record<string, unknown>): Transaction => ({
  id: r.id as string, organizationId: r.organization_id as string, provider: r.provider as Transaction["provider"], providerRef: r.provider_ref as string,
  paymentRef: (r.payment_ref as string | null) ?? null, kind: r.kind as Transaction["kind"], description: r.description as string,
  planId: (r.plan_id as string | null) ?? null, cycle: (r.billing_cycle as string | null) ?? null, credits: r.credits === null ? null : Number(r.credits),
  currency: r.currency as Currency, subtotal: Number(r.subtotal), discount: Number(r.discount), tax: Number(r.tax), total: Number(r.total),
  taxLines: (r.tax_lines as TaxLine[]) ?? [], couponCode: (r.coupon_code as string | null) ?? null, status: r.status as Transaction["status"],
  refunded: Number(r.refunded), refundOf: (r.refund_of as string | null) ?? null, invoiceNumber: (r.invoice_number as string | null) ?? null,
  providerInvoiceUrl: (r.provider_invoice_url as string | null) ?? null, buyer: r.buyer as Party, seller: r.seller as Party,
  createdBy: (r.created_by as string | null) ?? null, createdAt: new Date(r.created_at as string).toISOString(),
});

/** Indian financial year (April to March) of a date, e.g. 2026-27. */
export function financialYear(date: Date): string {
  const ist = new Date(date.getTime() + 5.5 * 36e5);
  const y = ist.getUTCMonth() >= 3 ? ist.getUTCFullYear() : ist.getUTCFullYear() - 1;
  return `${y}-${String((y + 1) % 100).padStart(2, "0")}`;
}

export interface TransactionInput {
  organizationId: string;
  provider: Transaction["provider"];
  providerRef: string;
  paymentRef?: string | null;
  kind: Transaction["kind"];
  description: string;
  planId?: string | null;
  cycle?: string | null;
  credits?: number | null;
  currency: Currency;
  subtotal: number;
  discount: number;
  taxLines: TaxLine[];
  total: number;
  couponCode?: string | null;
  providerInvoiceUrl?: string | null;
  refundOf?: string | null;
  createdBy?: string | null;
  /** send the receipt email */
  notify?: boolean;
}

async function partyOf(orgId: string, db: Database): Promise<Party> {
  const org = db.organizations.find((o) => o.id === orgId);
  const p = await billingProfile(orgId);
  return {
    name: p?.legalName || org?.name || "", gstin: p?.gstin ?? "", address: p?.address ?? "", state: p?.state ?? "",
    country: p?.country ?? "IN", email: p?.email || org?.email || "",
  };
}

/** Records a payment or refund once (by provider and reference) and numbers it. Returns the transaction, new or existing. */
export async function recordTransaction(t: TransactionInput): Promise<Transaction | null> {
  const existing = (await sqlQuery("SELECT * FROM billing_transactions WHERE provider = $1 AND provider_ref = $2", [t.provider, t.providerRef])).rows[0];
  if (existing) return toTransaction(existing);
  const db = await getDb();
  if (!db.organizations.some((o) => o.id === t.organizationId)) return null;
  const s = await billingSettings();
  const buyer = await partyOf(t.organizationId, db);
  const seller: Party = { name: s.sellerName, gstin: s.sellerGstin, address: s.sellerAddress, state: s.sellerState, country: "IN", email: "" };
  const tax = round2(t.taxLines.reduce((sum, l) => sum + l.amount, 0));
  const series = t.kind === "refund" ? `${s.invoicePrefix}-CN` : s.invoicePrefix;
  const id = newId("btx");
  const r = (await sqlQuery(
    `INSERT INTO billing_transactions (id, organization_id, provider, provider_ref, payment_ref, kind, description, plan_id, billing_cycle, credits, currency,
       subtotal, discount, tax, total, tax_lines, coupon_code, refund_of, invoice_number, provider_invoice_url, buyer, seller, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18, $19 || '/' || lpad(nextval('billing_invoice_seq')::text, 5, '0'), $20,$21,$22,$23)
     ON CONFLICT (provider, provider_ref) DO NOTHING RETURNING *`,
    [id, t.organizationId, t.provider, t.providerRef, t.paymentRef ?? null, t.kind, t.description, t.planId ?? null, t.cycle ?? null, t.credits ?? null, t.currency,
      round2(t.subtotal), round2(t.discount), tax, round2(t.total), JSON.stringify(t.taxLines), t.couponCode ?? null, t.refundOf ?? null,
      `${series}/${financialYear(new Date())}`, t.providerInvoiceUrl ?? null, JSON.stringify(buyer), JSON.stringify(seller), t.createdBy ?? null],
  )).rows[0];
  if (!r) return toTransaction((await sqlQuery("SELECT * FROM billing_transactions WHERE provider = $1 AND provider_ref = $2", [t.provider, t.providerRef])).rows[0]);
  const tx = toTransaction(r);
  if (t.notify !== false && t.kind !== "refund") await sendReceipt(tx).catch((error) => console.error("[billing] receipt", error));
  return tx;
}

export { formatMoney };

async function sendReceipt(tx: Transaction) {
  await mutate((d) => {
    const org = d.organizations.find((o) => o.id === tx.organizationId) as Organization | undefined;
    const payer = d.users.find((u) => u.id === tx.createdBy);
    const to = payer?.email || tx.buyer.email;
    if (!org || !to) return;
    queueEmail(d, "payment_receipt", to, {
      name: payer?.name ?? org.name, amount: formatMoney(tx.total, tx.currency), description: tx.description, invoiceNumber: tx.invoiceNumber ?? "",
      date: new Date(tx.createdAt).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }), link: `${appUrl()}/app/settings/transactions`,
    }, org);
  });
}

export async function transactionsOf(orgId: string | null, opts: { limit?: number; from?: string; to?: string; kind?: string } = {}): Promise<Transaction[]> {
  const where: string[] = [];
  const params: unknown[] = [];
  if (orgId) { params.push(orgId); where.push(`organization_id = $${params.length}`); }
  if (opts.from) { params.push(opts.from); where.push(`created_at >= $${params.length}`); }
  if (opts.to) { params.push(opts.to); where.push(`created_at < $${params.length}::date + 1`); }
  if (opts.kind) { params.push(opts.kind); where.push(`kind = $${params.length}`); }
  params.push(Math.min(opts.limit ?? 200, 1000));
  return (await sqlQuery(`SELECT * FROM billing_transactions ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY created_at DESC LIMIT $${params.length}`, params)).rows.map(toTransaction);
}

export async function transactionById(id: string): Promise<Transaction | null> {
  const r = (await sqlQuery("SELECT * FROM billing_transactions WHERE id = $1", [id])).rows[0];
  return r ? toTransaction(r) : null;
}

export async function transactionByPayment(provider: Transaction["provider"], paymentRef: string): Promise<Transaction | null> {
  const r = (await sqlQuery("SELECT * FROM billing_transactions WHERE provider = $1 AND payment_ref = $2 AND kind <> 'refund' ORDER BY created_at LIMIT 1", [provider, paymentRef])).rows[0];
  return r ? toTransaction(r) : null;
}

/**
 * Records a refund of a payment (once per provider refund id) and updates the payment's status.
 * Returns whether the payment is now fully refunded, so the caller can take back what it bought.
 */
export async function recordRefund(original: Transaction, refundRef: string, amount: number, createdBy: string | null = null): Promise<{ created: boolean; full: boolean }> {
  if ((await sqlQuery("SELECT 1 FROM billing_transactions WHERE provider = $1 AND provider_ref = $2", [original.provider, refundRef])).rowCount) {
    const now = await transactionById(original.id);
    return { created: false, full: now?.status === "refunded" };
  }
  // the refund is split like the payment: the same share of tax as of the total
  const share = original.total > 0 ? Math.min(1, amount / original.total) : 0;
  const taxLines = original.taxLines.map((l) => ({ ...l, amount: round2(l.amount * share) }));
  const tax = round2(taxLines.reduce((s, l) => s + l.amount, 0));
  await recordTransaction({
    organizationId: original.organizationId, provider: original.provider, providerRef: refundRef, paymentRef: original.paymentRef, kind: "refund",
    description: `Refund: ${original.description}`, planId: original.planId, cycle: original.cycle, credits: original.credits, currency: original.currency,
    subtotal: round2(amount - tax), discount: 0, taxLines, total: round2(amount), refundOf: original.id, createdBy, notify: false,
  });
  const refunded = Number((await sqlQuery("SELECT coalesce(sum(total), 0) AS n FROM billing_transactions WHERE refund_of = $1", [original.id])).rows[0].n);
  const full = refunded >= original.total - 0.005;
  await sqlQuery("UPDATE billing_transactions SET refunded = $2, status = CASE WHEN status IN ('disputed', 'dispute_lost') THEN status ELSE $3 END WHERE id = $1",
    [original.id, round2(refunded), full ? "refunded" : "partially_refunded"]);
  return { created: true, full };
}

/** A dispute (chargeback) was opened or decided. */
export async function setDisputeStatus(original: Transaction, state: "open" | "won" | "lost") {
  const status = state === "open" ? "disputed" : state === "lost" ? "dispute_lost" : original.refunded > 0 ? (original.refunded >= original.total - 0.005 ? "refunded" : "partially_refunded") : "paid";
  await sqlQuery("UPDATE billing_transactions SET status = $2 WHERE id = $1", [original.id, status]);
}

/** Takes back credits bought with a payment that was fully refunded or lost in a dispute. */
export async function removeCreditsOf(tx: Transaction, reason: string) {
  if (tx.kind !== "credits") return;
  await mutate((d) => {
    const ids = new Set([`aicp_${tx.providerRef}`, `aicp_${tx.paymentRef ?? ""}`]);
    const purchase = d.aiCreditPurchases.find((p) => ids.has(p.id));
    if (!purchase) return;
    d.aiCreditPurchases = d.aiCreditPurchases.filter((p) => p !== purchase);
    recordAudit(d, { user: null, organizationId: tx.organizationId, client: null }, {
      action: "billing.ai_credits_removed", entityType: "organization", entityId: tx.organizationId, previousValue: { pack: purchase.packName, credits: purchase.credits }, metadata: { reason, transaction: tx.id },
    });
  });
}

// ------------------------------------------------------------------------------------------- pricing a purchase
export type Priced = { quote: Quote; coupon: Coupon | null; rates: TaxRate[] };

/** Prices a purchase for an organization: its coupon (if any), its GST and the provider's currency. */
export async function priceFor(
  orgId: string, target: CouponTarget, usd: number, couponCode: string | null | undefined,
  currency: Currency, inrPerUsd: number | null, creditUsd = 0,
): Promise<Priced | { error: string }> {
  let coupon: Coupon | null = null;
  if (couponCode?.trim()) {
    const found = await checkCoupon(couponCode, orgId, target);
    if ("error" in found) return found;
    coupon = found.coupon;
  }
  const rates = taxRates(await billingSettings(), await billingProfile(orgId));
  const discountUsd = coupon ? couponDiscountUsd(coupon, usd) : 0;
  return { coupon, rates, quote: buildQuote({ usd, discountUsd, creditUsd, currency, inrPerUsd, rates, coupon }) };
}
