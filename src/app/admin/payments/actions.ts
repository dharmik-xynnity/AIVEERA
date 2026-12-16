"use server";

import { revalidatePath } from "next/cache";
import { assertSuperAdmin } from "@/lib/auth/session";
import { actorContext } from "@/lib/services/audit";
import {
  checkKeys, PAYMENT_PROVIDERS, PaymentConfigError, providerConfig, removeProvider, removeWebhookSecret, saveProvider, selectProvider, sendTestWebhook, type PaymentProvider,
} from "@/lib/services/payments";
import { BillingInputError, saveBillingSettings, refreshInrRate, createCoupon, setCouponActive, deleteCoupon, type CouponInput } from "@/lib/services/ledger";
import { appUrl } from "@/lib/utils";
import type { ActionState } from "@/components/ui/client";

const isProvider = (v: unknown): v is PaymentProvider => PAYMENT_PROVIDERS.includes(v as PaymentProvider);

async function run(task: (ctx: Awaited<ReturnType<typeof actorContext>>, userId: string) => Promise<string>): Promise<ActionState> {
  try {
    const s = await assertSuperAdmin();
    const message = await task({ ...(await actorContext(s.user)), organizationId: null }, s.user.id);
    revalidatePath("/admin/payments");
    revalidatePath("/admin/coupons");
    revalidatePath("/app", "layout");
    return { ok: true, message };
  } catch (error) {
    if (!(error instanceof PaymentConfigError) && !(error instanceof BillingInputError)) console.error("[payments]", error);
    return { error: (error as Error).message };
  }
}

export async function selectProviderAction(_: ActionState, form: FormData): Promise<ActionState> {
  const choice = form.get("provider");
  if (choice !== "none" && !isProvider(choice)) return { error: "Choose a payment provider." };
  return run(async (ctx, userId) => {
    await selectProvider(choice, ctx, userId);
    return "Payment provider saved.";
  });
}

export async function saveProviderKeysAction(provider: PaymentProvider, _: ActionState, form: FormData): Promise<ActionState> {
  if (!isProvider(provider)) return { error: "Choose a payment provider." };
  const text = (k: string) => String(form.get(k) ?? "").trim().slice(0, 500) || null;
  const rate = text("inrPerUsd");
  return run(async (ctx) => {
    await saveProvider(provider, {
      keyId: text("keyId"), secret: text("secret"), webhookSecret: text("webhookSecret"),
      currency: form.get("currency") === "INR" ? "INR" : "USD", inrPerUsd: rate === null ? null : Number(rate),
    }, ctx);
    return "Payment settings saved.";
  });
}

export async function testProviderAction(provider: PaymentProvider): Promise<ActionState> {
  if (!isProvider(provider)) return { error: "Choose a payment provider." };
  return run(async () => {
    const config = await providerConfig(provider);
    if (!config) throw new PaymentConfigError("Save this provider's keys first.");
    await checkKeys(config);
    return "The keys work.";
  });
}

export async function removeProviderAction(provider: PaymentProvider): Promise<ActionState> {
  if (!isProvider(provider)) return { error: "Choose a payment provider." };
  return run(async (ctx) => {
    await removeProvider(provider, ctx);
    return "The keys were removed.";
  });
}

export async function removeWebhookSecretAction(provider: PaymentProvider): Promise<ActionState> {
  if (!isProvider(provider)) return { error: "Choose a payment provider." };
  return run(async (ctx) => {
    await removeWebhookSecret(provider, ctx);
    return "The webhook secret was removed. Webhook events are refused until a new one is saved.";
  });
}

export async function testWebhookAction(provider: PaymentProvider): Promise<ActionState> {
  if (!isProvider(provider)) return { error: "Choose a payment provider." };
  return run(async () => {
    const url = await sendTestWebhook(provider, appUrl());
    return `A signed test event was accepted at ${url}. Check the provider's dashboard to see that its deliveries arrive too.`;
  });
}

export async function saveBillingSettingsAction(_: ActionState, form: FormData): Promise<ActionState> {
  const v = (k: string) => String(form.get(k) ?? "").trim().slice(0, 500);
  return run(async (ctx, userId) => {
    await saveBillingSettings({
      gstEnabled: form.get("gstEnabled") === "on", gstRate: Number(v("gstRate") || 18), sellerName: v("sellerName"), sellerGstin: v("sellerGstin"),
      sellerAddress: v("sellerAddress"), sellerState: v("sellerState"), invoicePrefix: v("invoicePrefix"),
      rateAuto: form.get("rateAuto") === "on", rateMargin: Number(v("rateMargin") || 0),
    }, ctx, userId);
    if (form.get("rateAuto") === "on") await refreshInrRate().catch((error) => console.error("[payments] rate", error));
    return "Tax and invoice settings saved.";
  });
}

export async function createCouponAction(_: ActionState, form: FormData): Promise<ActionState> {
  const v = (k: string) => String(form.get(k) ?? "").trim();
  const num = (k: string) => (v(k) === "" ? null : Number(v(k)));
  const date = (k: string, end = false) => (v(k) ? new Date(`${v(k)}T${end ? "23:59:59" : "00:00:00"}+05:30`).toISOString() : null);
  const kind = v("kind") === "amount" ? "amount" : "percent";
  const appliesTo = (["all", "plans", "credits"] as const).find((x) => x === v("appliesTo")) ?? "all";
  const duration = (["once", "repeating", "forever"] as const).find((x) => x === v("duration")) ?? "once";
  const input: CouponInput = {
    code: v("code"), description: v("description"), kind, percentOff: kind === "percent" ? num("percentOff") : null, amountOffUsd: kind === "amount" ? num("amountOffUsd") : null,
    appliesTo, planIds: form.getAll("planIds").map(String), cycles: form.getAll("cycles").map(String).filter((c) => c === "monthly" || c === "yearly"),
    duration, durationMonths: duration === "repeating" ? num("durationMonths") : null, startsAt: date("startsAt"), expiresAt: date("expiresAt", true),
    maxRedemptions: num("maxRedemptions"), perOrgLimit: num("perOrgLimit") ?? 1,
  };
  if (input.cycles.length === 2) input.cycles = [];
  return run(async (ctx, userId) => {
    await createCoupon(input, ctx, userId);
    return `Coupon ${input.code.toUpperCase()} created.`;
  });
}

export async function setCouponActiveAction(id: string, active: boolean): Promise<ActionState> {
  return run(async (ctx) => {
    await setCouponActive(String(id), Boolean(active), ctx);
    return active ? "Coupon turned on." : "Coupon turned off.";
  });
}

export async function deleteCouponAction(id: string): Promise<ActionState> {
  return run(async (ctx) => {
    await deleteCoupon(String(id), ctx);
    return "Coupon deleted.";
  });
}
