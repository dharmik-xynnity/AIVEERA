import crypto from "node:crypto";
import Stripe from "stripe";
import { decryptSecret, encryptSecret, secretHint } from "@/lib/ai/secret-box";
import { sqlQuery } from "@/lib/db/postgres";
import { mutate } from "@/lib/db/store";
import { recordAudit, type ActorContext } from "@/lib/services/audit";

/**
 * Payment providers (Admin → Payments): which one new payments use, and each provider's keys and currency.
 * Prices are kept in USD; a provider charging in INR converts them with the administrator's rate.
 */

export const PAYMENT_PROVIDERS = ["stripe", "razorpay"] as const;
export type PaymentProvider = (typeof PAYMENT_PROVIDERS)[number];
export type Currency = "USD" | "INR";
export type BillingMode = PaymentProvider | "sandbox" | "off";

export interface ProviderConfig {
  provider: PaymentProvider;
  /** Razorpay only */
  keyId: string | null;
  secret: string;
  webhookSecret: string | null;
  currency: Currency;
  inrPerUsd: number | null;
}

/** What the admin page may show: never the secrets. */
export interface ProviderSummary {
  provider: PaymentProvider;
  keyId: string | null;
  secretHint: string;
  hasWebhookSecret: boolean;
  live: boolean;
  currency: Currency;
  /** the rate charged with (the automatic rate when that is on) */
  inrPerUsd: number | null;
  /** the rate the administrator entered */
  manualInrPerUsd: number | null;
  /** set through STRIPE_SECRET_KEY instead of the admin page */
  fromEnv: boolean;
}

/** An error whose message may be shown to the administrator. */
export class PaymentConfigError extends Error {}

const isLive = (key: string) => key.includes("_live_");

async function providerRow(provider: PaymentProvider) {
  return (await sqlQuery("SELECT * FROM payment_providers WHERE provider = $1 AND deleted_at IS NULL", [provider])).rows[0];
}

/** A fetched rate older than this is not used; the administrator's rate applies again. */
export const RATE_MAX_AGE_HOURS = 72;

type RateSettings = { rateAuto: boolean; rateMargin: number; rateAutoValue: number | null; rateAutoAt: string | null };

/** The rupee rate to charge with: the day's rate plus the margin when automatic (and fresh), otherwise the administrator's. */
export function effectiveRate(manual: number | null, s: RateSettings, now = new Date()): number | null {
  if (s.rateAuto && s.rateAutoValue && s.rateAutoAt && now.getTime() - Date.parse(s.rateAutoAt) < RATE_MAX_AGE_HOURS * 36e5) {
    return Math.round(s.rateAutoValue * (1 + s.rateMargin / 100) * 10_000) / 10_000;
  }
  return manual;
}

async function rateSettings(): Promise<RateSettings> {
  const r = (await sqlQuery("SELECT rate_auto, rate_margin, rate_auto_value, rate_auto_at FROM billing_settings")).rows[0];
  return r
    ? { rateAuto: r.rate_auto, rateMargin: Number(r.rate_margin), rateAutoValue: r.rate_auto_value === null ? null : Number(r.rate_auto_value), rateAutoAt: r.rate_auto_at ? new Date(r.rate_auto_at).toISOString() : null }
    : { rateAuto: false, rateMargin: 0, rateAutoValue: null, rateAutoAt: null };
}

export async function providerConfig(provider: PaymentProvider): Promise<ProviderConfig | null> {
  const r = await providerRow(provider);
  if (r) {
    return {
      provider, keyId: r.key_id, secret: decryptSecret(r.secret), webhookSecret: r.webhook_secret ? decryptSecret(r.webhook_secret) : null,
      currency: r.currency, inrPerUsd: effectiveRate(r.inr_per_usd === null ? null : Number(r.inr_per_usd), await rateSettings()),
    };
  }
  if (provider === "stripe" && process.env.STRIPE_SECRET_KEY) {
    return { provider, keyId: null, secret: process.env.STRIPE_SECRET_KEY, webhookSecret: process.env.STRIPE_WEBHOOK_SECRET ?? null, currency: "USD", inrPerUsd: null };
  }
  return null;
}

export async function providerSummary(provider: PaymentProvider): Promise<ProviderSummary | null> {
  const r = await providerRow(provider);
  if (r) {
    return {
      provider, keyId: r.key_id, secretHint: r.secret_hint, hasWebhookSecret: Boolean(r.webhook_secret), live: r.live,
      currency: r.currency, inrPerUsd: effectiveRate(r.inr_per_usd === null ? null : Number(r.inr_per_usd), await rateSettings()),
      manualInrPerUsd: r.inr_per_usd === null ? null : Number(r.inr_per_usd), fromEnv: false,
    };
  }
  const env = provider === "stripe" ? process.env.STRIPE_SECRET_KEY : undefined;
  return env ? { provider, keyId: null, secretHint: secretHint(env), hasWebhookSecret: Boolean(process.env.STRIPE_WEBHOOK_SECRET), live: isLive(env), currency: "USD", inrPerUsd: null, manualInrPerUsd: null, fromEnv: true } : null;
}

/** The provider the administrator chose; before any choice, Stripe when STRIPE_SECRET_KEY is set. */
export async function activeProvider(): Promise<PaymentProvider | "none"> {
  const chosen = (await sqlQuery("SELECT active_provider FROM payment_settings")).rows[0]?.active_provider as PaymentProvider | "none" | undefined;
  return chosen ?? (process.env.STRIPE_SECRET_KEY ? "stripe" : "none");
}

/**
 * How new payments are taken. Without a provider, billing runs in sandbox mode during development; in production it is
 * off unless BILLING_SANDBOX=true, so a missing key can never hand out paid plans.
 */
export async function billingMode(): Promise<BillingMode> {
  const active = await activeProvider();
  if (active !== "none") return (await providerSummary(active)) ? active : "off";
  return process.env.NODE_ENV !== "production" || process.env.BILLING_SANDBOX === "true" ? "sandbox" : "off";
}

/** A USD price in the smallest unit of the currency it is charged in. */
export function minorUnits(usd: number, currency: Currency, inrPerUsd: number | null): number {
  if (currency === "USD") return Math.round(usd * 100);
  if (!inrPerUsd) throw new Error("No INR exchange rate is set (Admin → Payments).");
  return Math.round(usd * inrPerUsd * 100);
}

export const KEY_PATTERNS = {
  stripe: /^(sk|rk)_(test|live)_[A-Za-z0-9_]{8,250}$/,
  razorpayId: /^rzp_(test|live)_[A-Za-z0-9]{8,60}$/,
} as const;

export interface ProviderInput {
  keyId: string | null;
  /** null keeps the stored secret */
  secret: string | null;
  webhookSecret: string | null;
  currency: Currency;
  inrPerUsd: number | null;
}

/** Asks the provider whether the keys work. */
export async function checkKeys(c: Pick<ProviderConfig, "provider" | "keyId" | "secret">): Promise<void> {
  try {
    if (c.provider === "stripe") await stripeFor(c.secret).balance.retrieve();
    else await razorpay(c, "GET", "/orders?count=1");
  } catch (error) {
    const status = (error as { statusCode?: number }).statusCode;
    if (status === 401 || status === 403) throw new PaymentConfigError("The payment provider rejected these keys.");
    throw new PaymentConfigError("The payment provider could not be reached. Please try again.");
  }
}

export async function saveProvider(provider: PaymentProvider, input: ProviderInput, ctx: ActorContext): Promise<void> {
  const row = await providerRow(provider);
  if (!input.secret && !row) throw new PaymentConfigError("Enter the secret key.");
  if (provider === "stripe" && input.secret && !KEY_PATTERNS.stripe.test(input.secret)) throw new PaymentConfigError("That doesn't look like a Stripe secret key (sk_test_… or sk_live_…).");
  if (provider === "razorpay") {
    if (!KEY_PATTERNS.razorpayId.test(input.keyId ?? "")) throw new PaymentConfigError("That doesn't look like a Razorpay key ID (rzp_test_… or rzp_live_…).");
    if (row && input.keyId !== row.key_id && !input.secret) throw new PaymentConfigError("Enter the secret that belongs to the new key ID.");
    if (input.secret && !/^\S{8,200}$/.test(input.secret)) throw new PaymentConfigError("That doesn't look like a Razorpay key secret.");
  }
  if (input.inrPerUsd !== null && !(input.inrPerUsd > 0 && input.inrPerUsd < 100_000)) throw new PaymentConfigError("Enter how many rupees one US dollar is worth.");
  if (input.currency === "INR" && !input.inrPerUsd) throw new PaymentConfigError("Enter how many rupees one US dollar is worth.");
  const keyId = provider === "razorpay" ? input.keyId : null;
  if (input.secret) await checkKeys({ provider, keyId, secret: input.secret });
  const live = input.secret || provider === "razorpay" ? isLive(keyId ?? input.secret ?? "") : Boolean(row?.live);

  await mutate((d) => {
    d.sql.push({
      text: `INSERT INTO payment_providers (provider, key_id, secret, secret_hint, webhook_secret, live, currency, inr_per_usd, updated_at)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,now())
             ON CONFLICT (provider) DO UPDATE SET key_id = $2, secret = $3, secret_hint = $4, webhook_secret = $5, live = $6, currency = $7, inr_per_usd = $8, updated_at = now(), deleted_at = NULL`,
      params: [
        provider, keyId, input.secret ? encryptSecret(input.secret) : row!.secret, input.secret ? secretHint(input.secret) : row!.secret_hint,
        input.webhookSecret ? encryptSecret(input.webhookSecret) : row?.webhook_secret ?? null, live, input.currency, input.inrPerUsd,
      ],
    });
    recordAudit(d, ctx, {
      action: "settings.payment_provider_saved", entityType: "payment_provider", entityId: provider,
      previousValue: row ? { name: provider, keyId: row.key_id, live: row.live, currency: row.currency, inrPerUsd: row.inr_per_usd === null ? null : Number(row.inr_per_usd) } : null,
      newValue: { name: provider, keyId, live, currency: input.currency, inrPerUsd: input.inrPerUsd, secretChanged: Boolean(input.secret), webhookSecretChanged: Boolean(input.webhookSecret) },
    });
  });
}

export async function selectProvider(choice: PaymentProvider | "none", ctx: ActorContext, userId: string): Promise<void> {
  if (choice !== "none" && !(await providerSummary(choice))) throw new PaymentConfigError("Save this provider's keys first.");
  const before = await activeProvider();
  await mutate((d) => {
    d.sql.push({
      text: `INSERT INTO payment_settings (active_provider, updated_by) VALUES ($1, $2)
             ON CONFLICT (id) DO UPDATE SET active_provider = $1, updated_by = $2, updated_at = now()`,
      params: [choice, userId],
    });
    recordAudit(d, ctx, { action: "settings.payment_provider_selected", entityType: "payment_settings", entityId: null, previousValue: { provider: before }, newValue: { provider: choice } });
  });
}

/** Organizations whose subscription or prepaid period is still managed by the provider. */
async function runningPlans(provider: PaymentProvider): Promise<number> {
  const statuses = provider === "stripe" ? ["active", "trialing", "past_due", "unpaid", "paused"] : ["active"];
  return Number((await sqlQuery("SELECT count(*) AS n FROM billing_accounts WHERE provider = $1 AND subscription_status = ANY($2)", [provider, statuses])).rows[0].n);
}

/** Deletes a provider's saved keys. Not while new payments use it, or while plans are still paid through it. */
export async function removeProvider(provider: PaymentProvider, ctx: ActorContext): Promise<void> {
  const row = await providerRow(provider);
  if (!row) throw new PaymentConfigError("No keys are saved for this provider.");
  if ((await activeProvider()) === provider) throw new PaymentConfigError("New payments use this provider. Choose another provider (or none) first.");
  const running = await runningPlans(provider);
  if (running) throw new PaymentConfigError(`${running} organization${running === 1 ? " still pays" : "s still pay"} for a plan through this provider. Their plans need the keys until they end.`);
  await mutate((d) => {
    d.sql.push({ text: "UPDATE payment_providers SET deleted_at = now(), updated_at = now() WHERE provider = $1 AND deleted_at IS NULL", params: [provider] });
    recordAudit(d, ctx, { action: "settings.payment_provider_removed", entityType: "payment_provider", entityId: provider, previousValue: { name: provider, keyId: row.key_id, live: row.live } });
  });
}

/** Deletes a provider's webhook signing secret; its webhook then refuses every event until a new secret is saved. */
export async function removeWebhookSecret(provider: PaymentProvider, ctx: ActorContext): Promise<void> {
  const row = await providerRow(provider);
  if (!row?.webhook_secret) throw new PaymentConfigError("No webhook secret is saved for this provider.");
  await mutate((d) => {
    d.sql.push({ text: "UPDATE payment_providers SET webhook_secret = NULL, updated_at = now() WHERE provider = $1 AND deleted_at IS NULL", params: [provider] });
    recordAudit(d, ctx, { action: "settings.payment_webhook_secret_removed", entityType: "payment_provider", entityId: provider, previousValue: { name: provider } });
  });
}

/**
 * Sends a signed test event to this server's own webhook address, as the provider would. It proves that the address
 * answers and that the saved secret matches; that the provider can reach the address is shown in its dashboard.
 */
export async function sendTestWebhook(provider: PaymentProvider, baseUrl: string, fetcher: typeof fetch = fetch): Promise<string> {
  const c = await providerConfig(provider);
  if (!c) throw new PaymentConfigError("Save this provider's keys first.");
  if (!c.webhookSecret) throw new PaymentConfigError("Save the webhook signing secret first.");
  const id = `test_${crypto.randomBytes(8).toString("hex")}`;
  const created = Math.floor(Date.now() / 1000);
  let payload: string;
  let headers: Record<string, string>;
  if (provider === "stripe") {
    payload = JSON.stringify({ id: `evt_${id}`, object: "event", type: "aiveera.webhook_test", created, livemode: false, data: { object: { id } } });
    headers = { "stripe-signature": stripeFor(c.secret).webhooks.generateTestHeaderString({ payload, secret: c.webhookSecret }) };
  } else {
    payload = JSON.stringify({ entity: "event", event: "aiveera.webhook_test", contains: [], payload: {}, created_at: created });
    headers = { "x-razorpay-signature": crypto.createHmac("sha256", c.webhookSecret).update(payload).digest("hex") };
  }
  const url = `${baseUrl}/api/${provider}/webhook`;
  let res: Response;
  try {
    res = await fetcher(url, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: payload, signal: AbortSignal.timeout(15_000), cache: "no-store" });
  } catch {
    throw new PaymentConfigError(`${url} could not be reached from this server.`);
  }
  if (res.status === 400) throw new PaymentConfigError("The webhook refused the test event: the saved signing secret doesn't match.");
  if (!res.ok) throw new PaymentConfigError(`The webhook answered ${res.status}.`);
  return url;
}

// ------------------------------------------------------------------------------------------- clients
let stripeClient: { secret: string; client: Stripe } | null = null;
export function stripeFor(secret: string): Stripe {
  if (stripeClient?.secret === secret) return stripeClient.client;
  // STRIPE_API_BASE points at a local Stripe mock in tests
  const base = process.env.STRIPE_API_BASE ? new URL(process.env.STRIPE_API_BASE) : null;
  const client = new Stripe(secret, {
    appInfo: { name: "AIVEERA" },
    maxNetworkRetries: 2,
    ...(base ? { host: base.hostname, port: Number(base.port || 443), protocol: base.protocol.replace(":", "") as "http" | "https" } : {}),
  });
  stripeClient = { secret, client };
  return client;
}

export class RazorpayError extends Error {
  constructor(readonly statusCode: number, message: string) {
    super(message);
  }
}

export async function razorpay<T>(c: Pick<ProviderConfig, "keyId" | "secret">, method: "GET" | "POST", path: string, body?: unknown): Promise<T> {
  const res = await fetch(`https://api.razorpay.com/v1${path}`, {
    method,
    headers: { authorization: `Basic ${Buffer.from(`${c.keyId}:${c.secret}`).toString("base64")}`, ...(body ? { "content-type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(20_000),
    cache: "no-store",
  });
  const json = (await res.json().catch(() => null)) as { error?: { description?: string } | string } | null;
  if (!res.ok) {
    const e = json?.error;
    throw new RazorpayError(res.status, (typeof e === "string" ? e : e?.description) ?? `Razorpay answered ${res.status}`);
  }
  return json as T;
}

/** HMAC-SHA256 (hex) comparison in constant time: payment confirmations and webhooks. */
export function validHmac(payload: string, signature: string, secret: string): boolean {
  const expected = crypto.createHmac("sha256", secret).update(payload).digest();
  const given = Buffer.from(signature, "hex");
  return given.length === expected.length && crypto.timingSafeEqual(given, expected);
}
