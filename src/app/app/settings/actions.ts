"use server";

import dns from "node:dns/promises";
import { revalidatePath } from "next/cache";
import { assertOrgPermission } from "@/lib/auth/session";
import { getDb, mutate } from "@/lib/db/store";
import { aiAllowance } from "@/lib/ai/credits";
import { sha256 } from "@/lib/crypto";
import { actorContext, recordAudit } from "@/lib/services/audit";
import { orgBrandingSnapshot, orgNotificationSnapshot, orgProfileSnapshot } from "@/lib/audit-snapshots";
import { addSandboxCredits, billingAccount, buyCredits, changePlan, hasLiveSubscription, hasPrepaidPeriod, planPrice, portalUrl, type BillingResult, type Cycle } from "@/lib/services/billing";
import { BillingInputError, checkCoupon, couponLabel, priceFor, recordTransaction, redemptionSql, saveBillingProfile, type CouponTarget, type Quote } from "@/lib/services/ledger";
import { billingMode, providerConfig } from "@/lib/services/payments";
import { buyCreditsRazorpay, changePlanRazorpay, confirmRazorpay, planPurchase, quoteRazorpay } from "@/lib/services/razorpay";
import { hasFeature } from "@/lib/services/plans";
import { activeKey, ensureSigningKey, rotateSigningKey } from "@/lib/credentials/keys";
import { installPdfCertificate, preparePdfCertificate, removePdfCertificate, SigningCertificateError } from "@/lib/pdf-signing/service";
import { resolveCountry } from "@/lib/services/countries";
import type { PlanId } from "@/lib/types";
import { planChoiceError } from "@/lib/services/plans";
import type { ActionState } from "@/components/ui/client";

const str = (form: FormData, k: string, max = 300) => String(form.get(k) ?? "").trim().slice(0, max);

export async function updateOrgAction(_: ActionState, form: FormData): Promise<ActionState> {
  let s;
  try {
    s = await assertOrgPermission("org.manage");
  } catch (e) {
    return { error: (e as Error).message };
  }
  const name = str(form, "name", 120);
  if (name.length < 2) return { error: "Organization name is required." };
  const logo = String(form.get("logo") ?? "");
  if (logo && !/^data:image\/(png|jpe?g);base64,/.test(logo)) return { error: "Logo must be a PNG or JPEG image." };
  if (logo.length > 1_500_000) return { error: "Logo is too large (max ~1 MB)." };
  const website = str(form, "website", 200);
  if (website && !/^https?:\/\//.test(website)) return { error: "Website must start with http:// or https://" };
  const country = resolveCountry(await getDb(), form.get("country"), s.org.country);
  if (country === null) return { error: "Choose a country from the list." };
  const ctx = await actorContext(s.user);
  await mutate((d) => {
    const o = d.organizations.find((x) => x.id === s.org.id)!;
    const prev = orgProfileSnapshot(o);
    Object.assign(o, {
      name, website, email: str(form, "email", 200), phone: str(form, "phone", 40), address: str(form, "address", 300), country,
      description: str(form, "description", 1000), registrationNumber: str(form, "registrationNumber", 80), logo: form.get("removeLogo") ? null : logo || o.logo,
      updatedAt: new Date().toISOString(),
    });
    recordAudit(d, ctx, { action: "organization.updated", entityType: "organization", entityId: o.id, previousValue: prev, newValue: orgProfileSnapshot(o), metadata: { section: "Organization profile" } });
  });
  revalidatePath("/app", "layout");
  return { ok: true, message: "Organization profile saved." };
}

export async function updateBrandingAction(_: ActionState, form: FormData): Promise<ActionState> {
  let s;
  try {
    s = await assertOrgPermission("org.manage");
  } catch (e) {
    return { error: (e as Error).message };
  }
  const db = await getDb();
  if (!hasFeature(db, s.org, "custom_branding")) return { error: "Custom branding requires the Professional plan." };
  const hex = /^#[0-9a-fA-F]{6}$/;
  const primary = str(form, "primaryColor", 7);
  const accent = str(form, "accentColor", 7);
  if (!hex.test(primary) || !hex.test(accent)) return { error: "Colors must be hex values like #1e3a8a." };
  let domain = str(form, "customDomain", 120).toLowerCase() || null;
  if (domain) {
    if (!hasFeature(db, s.org, "custom_domain")) return { error: "Custom verification domains require the Business plan." };
    if (!/^(?!-)[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(domain)) return { error: "Enter a valid domain such as verify.example.com" };
    if (db.organizations.some((o) => o.customDomain === domain && o.id !== s.org.id)) return { error: "That domain is already in use." };
  } else domain = null;
  const ctx = await actorContext(s.user);
  await mutate((d) => {
    const o = d.organizations.find((x) => x.id === s.org.id)!;
    const prev = orgBrandingSnapshot(o);
    o.branding = {
      primaryColor: primary, accentColor: accent, verifyHeadline: str(form, "verifyHeadline", 120), emailFooter: str(form, "emailFooter", 200),
      hidePoweredBy: form.get("hidePoweredBy") === "on" && hasFeature(d, o, "custom_domain"),
    };
    if (o.customDomain !== domain) {
      o.customDomain = domain;
      o.customDomainVerified = false;
    }
    o.updatedAt = new Date().toISOString();
    recordAudit(d, ctx, { action: "branding.updated", entityType: "organization", entityId: o.id, previousValue: prev, newValue: orgBrandingSnapshot(o), metadata: { section: "Branding & domain" } });
  });
  revalidatePath("/app/settings/branding");
  return { ok: true, message: "Branding saved." };
}

export async function verifyDomainAction(): Promise<ActionState> {
  const s = await assertOrgPermission("org.manage");
  const org = (await getDb()).organizations.find((o) => o.id === s.org.id)!;
  if (!org.customDomain) return { error: "Add a custom domain first." };
  const expected = `aiveera-verify=${sha256(org.id).slice(0, 24)}`;
  try {
    const records = (await dns.resolveTxt(`_aiveera.${org.customDomain}`)).map((r) => r.join(""));
    if (!records.includes(expected)) return { error: `TXT record found but value doesn't match. Expected "${expected}".` };
  } catch {
    return { error: `No TXT record found at _aiveera.${org.customDomain}. DNS changes can take up to 48 hours to propagate.` };
  }
  await mutate((d) => {
    d.organizations.find((o) => o.id === s.org.id)!.customDomainVerified = true;
  });
  revalidatePath("/app/settings/branding");
  return { ok: true, message: "Domain verified! Point a CNAME to the platform to start serving verification pages." };
}

export async function updateNotificationsAction(_: ActionState, form: FormData): Promise<ActionState> {
  let s;
  try {
    s = await assertOrgPermission("org.manage");
  } catch (e) {
    return { error: (e as Error).message };
  }
  const days = String(form.get("reminderDays") ?? "")
    .split(",")
    .map((x) => Number(x.trim()))
    .filter((n) => Number.isInteger(n) && n > 0 && n <= 365)
    .slice(0, 5);
  const ctx = await actorContext(s.user);
  await mutate((d) => {
    const o = d.organizations.find((x) => x.id === s.org.id)!;
    const prevSettings = orgNotificationSnapshot(o);
    o.settings = {
      sendIssueEmail: form.get("sendIssueEmail") === "on",
      notifyOnRevoke: form.get("notifyOnRevoke") === "on",
      expiryReminders: form.get("expiryReminders") === "on",
      reminderDays: days.length ? [...new Set(days)].sort((a, b) => b - a) : [30, 7],
      publicRevocationReason: form.get("publicRevocationReason") === "on",
      approval: o.settings.approval,
    };
    recordAudit(d, ctx, { action: "organization.updated", entityType: "organization", entityId: o.id, previousValue: prevSettings, newValue: orgNotificationSnapshot(o), metadata: { section: "Notifications" } });
  });
  revalidatePath("/app/settings/notifications");
  return { ok: true, message: "Notification preferences saved." };
}

/** Approval before issuing (AV-75): off, every certificate, bulk batches only, or chosen templates. */
export async function updateApprovalAction(_: ActionState, form: FormData): Promise<ActionState> {
  let s;
  try {
    s = await assertOrgPermission("org.manage");
  } catch (e) {
    return { error: (e as Error).message };
  }
  const raw = String(form.get("mode") ?? "off");
  const mode = (["off", "all", "bulk", "templates"] as const).find((m) => m === raw) ?? "off";
  const db = await getDb();
  const own = new Set(db.templates.filter((t) => t.organizationId === s.org.id).map((t) => t.id));
  const templateIds = [...new Set(form.getAll("templateId").map(String))].filter((id) => own.has(id)).slice(0, 200);
  if (mode === "templates" && !templateIds.length) return { error: "Choose at least one template that needs approval." };
  const ctx = await actorContext(s.user);
  await mutate((d) => {
    const o = d.organizations.find((x) => x.id === s.org.id)!;
    const previous = o.settings.approval ?? { mode: "off", templateIds: [] };
    o.settings = { ...o.settings, approval: { mode, templateIds: mode === "templates" ? templateIds : [] } };
    o.updatedAt = new Date().toISOString();
    recordAudit(d, ctx, {
      action: "organization.updated", entityType: "organization", entityId: o.id, previousValue: { approval: previous }, newValue: { approval: o.settings.approval },
      metadata: { section: "Approvals" },
    });
  });
  revalidatePath("/app/settings/approvals");
  revalidatePath("/app/approvals");
  return { ok: true, message: "Approval settings saved." };
}

const billingOff: BillingResult = { error: "Online payments aren't set up yet. Please contact support to change your plan." };

/** Changes the plan: through the payment provider, or instantly and without charge in sandbox mode. */
export async function changePlanAction(planId: PlanId, cycle: "monthly" | "yearly", couponCode: string | null = null): Promise<BillingResult> {
  let s;
  try {
    s = await assertOrgPermission("billing.manage");
  } catch (e) {
    return { error: (e as Error).message };
  }
  if (planId === "enterprise") return { error: "Enterprise plans are arranged with our sales team." };
  if (cycle !== "monthly" && cycle !== "yearly") return { error: "Choose monthly or yearly billing." };
  // inactive and removed plans stay with the organizations on them, but nobody else can choose them
  const notOffered = planChoiceError(await getDb(), s.org, planId);
  if (notOffered) return { error: notOffered };
  const mode = await billingMode();
  const account = await billingAccount(s.org.id);
  // a running subscription or prepaid period stays with the provider it was bought with
  const subscribed = hasLiveSubscription(account);
  if (mode === "off" && !subscribed) return billingOff;
  if (mode !== "razorpay" && !subscribed && hasPrepaidPeriod(account)) return { error: `Your current plan is paid until ${account!.currentPeriodEnd!.slice(0, 10)}. You can change it after that date.` };
  if (mode === "stripe" || mode === "razorpay" || subscribed) {
    try {
      const code = couponCode ? String(couponCode).slice(0, 40) : null;
      const result = mode === "razorpay" && !subscribed ? await changePlanRazorpay(s.org, s.user, planId, cycle, code) : await changePlan(s.org, s.user, planId, cycle, code);
      revalidatePath("/app", "layout");
      return result;
    } catch (error) {
      console.error("[billing]", error);
      return { error: "The payment service could not be reached. Please try again." };
    }
  }
  // sandbox: applied at once without a charge, but priced and recorded like a payment so invoices can be tried out
  const plan = (await getDb()).plans.find((p) => p.id === planId);
  const price = plan ? planPrice(plan, cycle) : null;
  const priced = price ? await priceFor(s.org.id, { kind: "plan", planId, cycle }, price, couponCode, "USD", null) : null;
  if (priced && "error" in priced) return priced;
  const ctx = await actorContext(s.user);
  await mutate((d) => {
    const o = d.organizations.find((x) => x.id === s.org.id)!;
    const prev = { planId: o.planId, billingCycle: o.billingCycle };
    o.planId = planId;
    o.billingCycle = cycle;
    recordAudit(d, ctx, { action: "organization.plan_changed", entityType: "organization", entityId: o.id, previousValue: prev, newValue: { planId, billingCycle: cycle } });
  });
  if (priced && plan) await recordSandbox(s.org.id, s.user.id, priced.quote, { kind: "plan", description: `AIVEERA ${plan.name} (${cycle}), sandbox`, planId, cycle });
  revalidatePath("/app", "layout");
  return { ok: true, message: "Plan updated." };
}

async function recordSandbox(orgId: string, userId: string, q: Quote, item: { kind: "plan" | "credits"; description: string; planId?: string; cycle?: string; credits?: number }) {
  const ref = `sandbox_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  await recordTransaction({
    organizationId: orgId, provider: "sandbox", providerRef: ref, kind: item.kind, description: item.description, planId: item.planId ?? null, cycle: item.cycle ?? null,
    credits: item.credits ?? null, currency: q.currency, subtotal: q.subtotal, discount: q.discount + q.credit, taxLines: q.taxLines, total: q.total,
    couponCode: q.couponCode, createdBy: userId, notify: false,
  });
  if (q.couponId) await mutate((d) => { d.sql.push(redemptionSql(q.couponId!, orgId, "sandbox", ref, q.discountUsd)); });
}

export type QuoteResult = { quote?: Quote; error?: string; prorated?: boolean };

/** What a purchase costs with the organization's GST and an optional coupon, before paying. */
export async function quoteAction(target: CouponTarget, couponCode: string | null): Promise<QuoteResult> {
  let s;
  try {
    s = await assertOrgPermission("billing.manage");
  } catch (e) {
    return { error: (e as Error).message };
  }
  const code = couponCode ? String(couponCode).slice(0, 40) : null;
  const db = await getDb();
  let usd: number | null = null;
  if (target?.kind === "plan" && (target.cycle === "monthly" || target.cycle === "yearly")) {
    const notOffered = planChoiceError(db, s.org, target.planId);
    if (notOffered) return { error: notOffered };
    const plan = db.plans.find((p) => p.id === target.planId);
    usd = plan ? planPrice(plan, target.cycle as Cycle) : null;
  } else if (target?.kind === "credits") {
    usd = db.aiCreditPacks.find((p) => p.id === target.packId && p.active)?.priceUsd ?? null;
  }
  if (!usd) return { error: "That is no longer available." };
  try {
    const mode = await billingMode();
    const subscribed = target.kind === "plan" && hasLiveSubscription(await billingAccount(s.org.id));
    if (mode === "off" && !subscribed) return billingOff;
    if (mode === "razorpay" && !subscribed) {
      const r = target.kind === "plan" ? await planPurchase(s.org.id, target.planId as PlanId, target.cycle, code) : await quoteRazorpay(s.org.id, target, usd, code);
      if ("error" in r) return { error: r.error };
      return { quote: { ...r.quote, startsAt: "startsAt" in r ? (r.startsAt as string | null) : null } };
    }
    const config = mode === "stripe" || subscribed ? await providerConfig("stripe") : null;
    const r = await priceFor(s.org.id, target, usd, code, config?.currency ?? "USD", config?.inrPerUsd ?? null);
    if ("error" in r) return r;
    // Stripe charges only the difference for the rest of the period when the plan changes
    return { quote: r.quote, prorated: subscribed };
  } catch (error) {
    console.error("[billing] quote", error);
    return { error: "The price could not be worked out. Please try again." };
  }
}

/** The organization's details printed on invoices (legal name, GSTIN, address). */
export async function saveBillingProfileAction(_: ActionState, form: FormData): Promise<ActionState> {
  let s;
  try {
    s = await assertOrgPermission("billing.manage");
  } catch (e) {
    return { error: (e as Error).message };
  }
  const v = (k: string) => String(form.get(k) ?? "");
  try {
    await saveBillingProfile(s.org.id, { legalName: v("legalName"), gstin: v("gstin"), address: v("address"), state: v("state"), country: v("country") || "IN", email: v("email") }, await actorContext(s.user));
  } catch (error) {
    if (error instanceof BillingInputError) return { error: error.message };
    throw error;
  }
  revalidatePath("/app/settings/billing");
  return { ok: true, message: "Invoice details saved." };
}

/** Buys an AI credit top-up, valid until the end of the calendar month (no charge in sandbox mode). */
export async function buyCreditPackAction(packId: string, couponCode: string | null = null): Promise<BillingResult> {
  let s;
  try {
    s = await assertOrgPermission("billing.manage");
  } catch (e) {
    return { error: (e as Error).message };
  }
  const db = await getDb();
  if (aiAllowance(db, s.org).limit < 0) return { error: "Your plan already includes unlimited AI credits." };
  const mode = await billingMode();
  if (mode === "off") return billingOff;
  if (mode === "stripe" || mode === "razorpay") {
    try {
      const code = couponCode ? String(couponCode).slice(0, 40) : null;
      return mode === "stripe" ? await buyCredits(s.org, s.user, packId, code) : await buyCreditsRazorpay(s.org, s.user, packId, code);
    } catch (error) {
      console.error("[billing]", error);
      return { error: "The payment service could not be reached. Please try again." };
    }
  }
  const pack = db.aiCreditPacks.find((p) => p.id === packId && p.active);
  const priced = pack ? await priceFor(s.org.id, { kind: "credits", packId }, pack.priceUsd, couponCode, "USD", null) : null;
  if (priced && "error" in priced) return priced;
  const result = await addSandboxCredits(s.org, s.user, packId, await actorContext(s.user));
  if (result.ok && priced && pack) await recordSandbox(s.org.id, s.user.id, priced.quote, { kind: "credits", description: `${pack.name} — ${pack.credits.toLocaleString("en-US")} AI credits, sandbox`, credits: pack.credits });
  revalidatePath("/app", "layout");
  return result;
}

/** Razorpay Checkout finished: the payment is verified and applied. */
export async function confirmRazorpayAction(orderId: string, paymentId: string, signature: string): Promise<BillingResult> {
  let s;
  try {
    s = await assertOrgPermission("billing.manage");
  } catch (e) {
    return { error: (e as Error).message };
  }
  try {
    const result = await confirmRazorpay(s.org.id, String(orderId), String(paymentId), String(signature));
    revalidatePath("/app", "layout");
    return result;
  } catch (error) {
    console.error("[billing]", error);
    return { ok: true, message: "Your payment is being confirmed. Your plan or credits are updated as soon as it arrives." };
  }
}

/** Opens Stripe's page for payment methods, invoices and cancellation. */
export async function billingPortalAction(): Promise<BillingResult> {
  let s;
  try {
    s = await assertOrgPermission("billing.manage");
  } catch (e) {
    return { error: (e as Error).message };
  }
  if (!(await providerConfig("stripe"))) return billingOff;
  try {
    const url = await portalUrl(s.org.id);
    return url ? { ok: true, redirect: url } : { error: "There is no billing account yet. It is created with your first payment." };
  } catch (error) {
    console.error("[billing]", error);
    return { error: "The payment service could not be reached. Please try again." };
  }
}

/** Checks a discount code before a purchase is chosen; the price shows the discount when paying. */
export async function checkCouponAction(code: string): Promise<{ label?: string; scope?: string; error?: string }> {
  let s;
  try {
    s = await assertOrgPermission("billing.manage");
  } catch (e) {
    return { error: (e as Error).message };
  }
  const found = await checkCoupon(String(code ?? "").slice(0, 40), s.org.id, null);
  if ("error" in found) return { error: found.error };
  const c = found.coupon;
  return { label: couponLabel(c), scope: c.appliesTo === "plans" ? "plans" : c.appliesTo === "credits" ? "credits" : "all" };
}

/** Creates the Open Badges signing key, or rotates it: the old key is retired but stays published (AV-69). */
export async function rotateSigningKeyAction(): Promise<ActionState> {
  let s;
  try {
    s = await assertOrgPermission("org.manage");
  } catch (e) {
    return { error: (e as Error).message };
  }
  if (!hasFeature(await getDb(), s.org, "open_badges")) return { error: "Open Badges credentials require the Business plan or higher." };
  const ctx = await actorContext(s.user);
  const rotated = await mutate((d) => {
    if (!activeKey(d, s.org.id)) {
      const key = ensureSigningKey(d, s.org.id);
      recordAudit(d, ctx, { action: "credential_key.created", entityType: "organization", entityId: s.org.id, newValue: { keyId: key.id } });
      return false;
    }
    const { retired, created } = rotateSigningKey(d, s.org.id);
    recordAudit(d, ctx, { action: "credential_key.rotated", entityType: "organization", entityId: s.org.id, previousValue: { keyId: retired?.id ?? null }, newValue: { keyId: created.id } });
    return true;
  });
  revalidatePath("/app/settings/branding");
  return { ok: true, message: rotated ? "Signing key rotated. Earlier credentials keep verifying with the retired key." : "Signing key created." };
}

const pdfCertificateAudit = (c: { id: string; subject: string; issuer: string; serialNumber: string; fingerprint: string; notAfter: string }) => ({
  certificateId: c.id, subject: c.subject, issuer: c.issuer, serialNumber: c.serialNumber, fingerprint: c.fingerprint, notAfter: c.notAfter,
});

/** Uploads the organization's own PDF signing certificate (.p12 + password), replacing any earlier one (AV-70). */
export async function uploadPdfCertificateAction(_: ActionState, form: FormData): Promise<ActionState> {
  let s;
  try {
    s = await assertOrgPermission("org.manage");
  } catch (e) {
    return { error: (e as Error).message };
  }
  if (!hasFeature(await getDb(), s.org, "pdf_signing")) return { error: "Signing PDFs with your own certificate requires the Business plan or higher." };
  const file = form.get("file");
  if (!(file instanceof File) || !file.size) return { error: "Choose a .p12 or .pfx certificate file." };
  if (file.size > 100_000) return { error: "The certificate file is too large." };
  const password = String(form.get("password") ?? "");
  const bytes = new Uint8Array(await file.arrayBuffer());
  // read and check the file before taking the database write lock
  let prepared;
  try {
    prepared = preparePdfCertificate(s.org.id, bytes, password, s.user.id);
  } catch (e) {
    if (e instanceof SigningCertificateError) return { error: e.message };
    throw e;
  }
  const ctx = await actorContext(s.user);
  await mutate((d) => {
    const { created, replaced } = installPdfCertificate(d, prepared);
    recordAudit(d, ctx, {
      action: replaced ? "pdf_certificate.replaced" : "pdf_certificate.uploaded", entityType: "organization", entityId: s.org.id,
      previousValue: replaced ? pdfCertificateAudit(replaced) : null, newValue: pdfCertificateAudit(created),
    });
  });
  revalidatePath("/app/settings/branding");
  return { ok: true, message: "Signing certificate saved. New PDFs are signed with it." };
}

/** Stops signing with the organization's own certificate; the platform certificate signs again. */
export async function removePdfCertificateAction(): Promise<ActionState> {
  let s;
  try {
    s = await assertOrgPermission("org.manage");
  } catch (e) {
    return { error: (e as Error).message };
  }
  const ctx = await actorContext(s.user);
  const removed = await mutate((d) => {
    const ended = removePdfCertificate(d, s.org.id);
    if (ended) recordAudit(d, ctx, { action: "pdf_certificate.removed", entityType: "organization", entityId: s.org.id, previousValue: pdfCertificateAudit(ended) });
    return Boolean(ended);
  });
  revalidatePath("/app/settings/branding");
  return removed ? { ok: true, message: "Signing certificate removed. PDFs are signed with the platform certificate." } : { error: "There is no certificate to remove." };
}
