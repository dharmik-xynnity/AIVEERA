"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { runRetention } from "@/lib/services/retention";
import { deleteOrganization } from "@/lib/services/offboarding";
import { billingAccount, endSubscription, hasLiveSubscription } from "@/lib/services/billing";
import { assertSuperAdmin } from "@/lib/auth/session";
import { getDb, mutate } from "@/lib/db/store";
import { sqlQuery } from "@/lib/db/postgres";
import { FEATURE_LABELS } from "@/lib/defaults";
import { isSystemPlan, newPlanId, planChoiceError } from "@/lib/services/plans";
import { newId } from "@/lib/crypto";
import { issueToken } from "@/lib/auth/tokens";
import { actorContext, recordAudit } from "@/lib/services/audit";
import { planSnapshot, userAccessSnapshot } from "@/lib/audit-snapshots";
import { queueEmail } from "@/lib/services/mail";
import { revokeCertificate, setSuspension } from "@/lib/services/certificates";
import { runExpiryReminders } from "@/lib/services/reminders";
import { installPdfCertificate, preparePdfCertificate, removePdfCertificate, SigningCertificateError } from "@/lib/pdf-signing/service";
import { appUrl, slugify } from "@/lib/utils";
import type { FraudReport, OrgVerificationStatus, PlanFeature, PlanId } from "@/lib/types";
import type { ActionState } from "@/components/ui/client";
import { updateEnquiryStatus, type EnquiryStatus } from "@/lib/services/enquiries";
import { contractSchema, manualPaymentSchema, recordManualEnterprisePayment, saveEnterpriseContract } from "@/lib/services/contracts";

async function ctx() {
  const s = await assertSuperAdmin();
  return { s, ctx: await actorContext(s.user) };
}

export async function setOrgStatusAction(orgId: string, status: OrgVerificationStatus, note: string): Promise<ActionState> {
  const { ctx: c } = await ctx();
  await mutate((d) => {
    const o = d.organizations.find((x) => x.id === orgId);
    if (!o) return;
    const prev = o.verificationStatus;
    o.verificationStatus = status;
    o.verificationNote = note || null;
    o.updatedAt = new Date().toISOString();
    if (status === "suspended") for (const u of d.users.filter((x) => x.organizationId === orgId)) u.sessionVersion++;
    const action = { verified: "organization.verified", rejected: "organization.rejected", suspended: "organization.suspended", pending: "organization.updated" }[status];
    recordAudit(d, { ...c, organizationId: null }, { action, entityType: "organization", entityId: orgId, organizationId: orgId, previousValue: { verificationStatus: prev }, newValue: { verificationStatus: status, note } });
  });
  revalidatePath("/admin", "layout");
  return { ok: true, message: `Organization marked ${status}.` };
}

export async function setOrgPlanAction(orgId: string, planId: PlanId): Promise<ActionState> {
  const { ctx: c } = await ctx();
  const db = await getDb();
  const org = db.organizations.find((o) => o.id === orgId);
  if (!org) return { error: "Organization not found." };
  const notOffered = planChoiceError(db, org, planId);
  if (notOffered) return { error: notOffered };
  // Stripe sets the plan of a subscription again at every change and renewal, so a plan set here would not stay
  const account = await billingAccount(orgId);
  if (hasLiveSubscription(account) && account!.planId !== planId) {
    return { error: "This organization pays for its plan through a Stripe subscription, which would set the plan back. Change or cancel the subscription in Stripe first." };
  }
  await mutate((d) => {
    const o = d.organizations.find((x) => x.id === orgId);
    if (!o) return;
    const prev = o.planId;
    o.planId = planId;
    recordAudit(d, { ...c, organizationId: null }, { action: "organization.plan_changed", entityType: "organization", entityId: orgId, organizationId: orgId, previousValue: { planId: prev }, newValue: { planId } });
  });
  revalidatePath(`/admin/organizations/${orgId}`);
  return { ok: true, message: "Plan updated." };
}

/** Extra AI credits per month on top of the organization's plan (sales top-ups, goodwill). */
export async function setOrgAiExtraCreditsAction(orgId: string, _: ActionState, form: FormData): Promise<ActionState> {
  const { ctx: c } = await ctx();
  const value = Number(String(form.get("aiExtraCredits") ?? "").trim());
  if (!Number.isInteger(value) || value < 0 || value > 1_000_000) return { error: "Enter a whole number of credits (0 or more)." };
  await mutate((d) => {
    const o = d.organizations.find((x) => x.id === orgId);
    if (!o) return;
    const prev = o.aiExtraCredits ?? 0;
    o.aiExtraCredits = value;
    recordAudit(d, { ...c, organizationId: null }, { action: "organization.ai_credits_changed", entityType: "organization", entityId: orgId, organizationId: orgId, previousValue: { aiExtraCredits: prev }, newValue: { aiExtraCredits: value } });
  });
  revalidatePath(`/admin/organizations/${orgId}`);
  return { ok: true, message: value ? `${value.toLocaleString("en-US")} extra credits per month.` : "Extra credits removed." };
}

export async function setUserStatusAction(userId: string, status: "active" | "suspended"): Promise<ActionState> {
  const { s, ctx: c } = await ctx();
  if (userId === s.user.id) return { error: "You cannot change your own status." };
  await mutate((d) => {
    const u = d.users.find((x) => x.id === userId);
    if (!u) return;
    const before = userAccessSnapshot(u);
    u.status = status;
    u.sessionVersion++;
    recordAudit(d, c, { action: status === "suspended" ? "user.suspended" : "user.activated", entityType: "user", entityId: userId, organizationId: u.organizationId, previousValue: { name: u.name, email: u.email, ...before }, newValue: { name: u.name, email: u.email, ...userAccessSnapshot(u) } });
  });
  revalidatePath("/admin/users");
  return { ok: true };
}

export async function resetUserAction(userId: string, what: "password" | "mfa" | "sessions"): Promise<ActionState> {
  const { ctx: c } = await ctx();
  let msg = "";
  await mutate((d) => {
    const u = d.users.find((x) => x.id === userId);
    if (!u) return;
    const before = { mfaEnabled: u.mfaEnabled, lockedUntil: u.lockedUntil, failedLogins: u.failedLogins, sessions: "active" };
    if (what === "password") {
      const token = issueToken(d, u.id, "password_reset", 24);
      queueEmail(d, "password_reset", u.email, { name: u.name, link: `${appUrl()}/reset-password?token=${token}` });
      u.failedLogins = 0;
      u.lockedUntil = null;
      msg = `Password reset link emailed to ${u.email}.`;
    } else if (what === "mfa") {
      u.mfaEnabled = false;
      u.mfaSecret = null;
      u.sessionVersion++;
      msg = "MFA reset — the user must re-enroll.";
    } else {
      u.sessionVersion++;
      msg = "All sessions revoked.";
    }
    recordAudit(d, c, { action: what === "mfa" ? "user.mfa_disabled" : "user.password_reset", entityType: "user", entityId: u.id, organizationId: u.organizationId, previousValue: before, newValue: { mfaEnabled: u.mfaEnabled, lockedUntil: u.lockedUntil, failedLogins: u.failedLogins, sessions: what === "password" ? "active (reset link sent)" : "revoked" }, metadata: { adminReset: what, email: u.email } });
  });
  revalidatePath("/admin/users");
  return { ok: true, message: msg };
}

export async function adminCertificateAction(certId: string, op: "suspend" | "reinstate" | "revoke", reason: string): Promise<ActionState> {
  const { ctx: c } = await ctx();
  try {
    if (op === "revoke") await revokeCertificate(c, null, certId, reason || "Revoked by platform administrator", true, false);
    else await setSuspension(c, certId, op === "suspend", reason || "Under investigation");
  } catch (e) {
    return { error: (e as Error).message };
  }
  revalidatePath("/admin/certificates");
  return { ok: true, message: "Certificate updated." };
}

export async function updateFraudAction(id: string, status: FraudReport["status"], resolution: string): Promise<ActionState> {
  const { ctx: c } = await ctx();
  await mutate((d) => {
    const r = d.fraudReports.find((x) => x.id === id);
    if (!r) return;
    const before = { status: r.status, resolution: r.resolution, resolvedAt: r.resolvedAt };
    r.status = status;
    r.resolution = resolution || r.resolution;
    if (status === "resolved" || status === "dismissed") r.resolvedAt = new Date().toISOString();
    recordAudit(d, c, { action: "fraud.updated", entityType: "fraud_report", entityId: id, certificateNumber: r.certificateNumber, previousValue: before, newValue: { status: r.status, resolution: r.resolution, resolvedAt: r.resolvedAt } });
  });
  revalidatePath("/admin/fraud");
  return { ok: true };
}

export async function saveCategoryAction(_: ActionState, form: FormData): Promise<ActionState> {
  const { ctx: c } = await ctx();
  const id = String(form.get("id") ?? "");
  const name = String(form.get("name") ?? "").trim().slice(0, 60);
  if (name.length < 2) return { error: "Name is required." };
  if (!id && (await getDb()).categories.some((x) => x.slug === slugify(name))) return { error: "Category already exists." };
  await mutate((d) => {
    let before: Record<string, unknown> | null = null;
    let after: Record<string, unknown> | null = null;
    if (id) {
      const cat = d.categories.find((x) => x.id === id);
      if (cat) {
        before = { name: cat.name, description: cat.description, active: cat.active };
        cat.name = name;
        cat.description = String(form.get("description") ?? "").slice(0, 200);
        cat.active = form.get("active") === "on";
        after = { name: cat.name, description: cat.description, active: cat.active };
      }
    } else {
      const slug = slugify(name);
      if (d.categories.some((x) => x.slug === slug)) throw new Error("Category already exists");
      const cat = { id: newId("cat"), name, slug, description: String(form.get("description") ?? "").slice(0, 200), active: true };
      d.categories.push(cat);
      after = { name: cat.name, slug: cat.slug, description: cat.description, active: true };
    }
    recordAudit(d, c, { action: id ? "category.updated" : "category.created", entityType: "category", entityId: id || null, previousValue: before, newValue: after });
  });
  revalidatePath("/admin/categories");
  return { ok: true, message: "Category saved." };
}

/** The editable fields of a plan, read from the plan form. Returns an error message when a value is out of range. */
function planFields(form: FormData): { error: string } | { name: string; description: string; priceMonthly: number | null; priceYearly: number | null; certificateLimit: number; staffLimit: number; aiCreditsMonthly: number; features: PlanFeature[]; sortOrder: number | null; highlight: boolean } {
  const num = (k: string) => {
    const v = String(form.get(k) ?? "").trim();
    return v === "" ? null : Number(v);
  };
  const name = String(form.get("name") ?? "").trim().slice(0, 40);
  if (name.length < 2) return { error: "Enter a plan name." };
  const priceMonthly = num("priceMonthly"), priceYearly = num("priceYearly");
  for (const v of [priceMonthly, priceYearly]) if (v != null && (!Number.isFinite(v) || v < 0 || v > 1_000_000)) return { error: "Enter prices between 0 and 1,000,000, or leave them blank." };
  const limit = (v: number | null) => (v == null || !Number.isFinite(v) ? -1 : Math.max(-1, Math.round(v)));
  const credits = num("aiCreditsMonthly");
  const sortOrder = num("sortOrder");
  return {
    name,
    description: String(form.get("description") ?? "").trim().slice(0, 200),
    priceMonthly, priceYearly,
    certificateLimit: limit(num("certificateLimit")),
    staffLimit: limit(num("staffLimit")),
    aiCreditsMonthly: credits == null || !Number.isFinite(credits) ? 0 : Math.max(-1, Math.round(credits)),
    features: form.getAll("features").map(String).filter((f) => f in FEATURE_LABELS) as PlanFeature[],
    sortOrder: sortOrder == null || !Number.isFinite(sortOrder) ? null : Math.max(-100_000, Math.min(100_000, Math.round(sortOrder))),
    highlight: form.get("highlight") === "on",
  };
}

export async function savePlanAction(_: ActionState, form: FormData): Promise<ActionState> {
  const { ctx: c } = await ctx();
  const id = String(form.get("id")) as PlanId;
  const f = planFields(form);
  if ("error" in f) return { error: f.error };
  const result = await mutate((d): ActionState => {
    const p = d.plans.find((x) => x.id === id);
    if (!p) return { error: "Plan not found." };
    const prev = planSnapshot(p);
    Object.assign(p, { ...f, sortOrder: f.sortOrder ?? p.sortOrder });
    // one plan at most carries the "Most popular" highlight
    if (f.highlight) for (const other of d.plans) if (other.id !== id) other.highlight = false;
    recordAudit(d, c, { action: "plan.updated", entityType: "plan", entityId: id, previousValue: prev, newValue: planSnapshot(p) });
    return { ok: true, message: "Plan saved." };
  });
  revalidatePlans();
  return result;
}

function revalidatePlans() {
  revalidatePath("/admin/plans");
  revalidatePath("/pricing");
  revalidatePath("/app/settings/billing");
}

/** Adds a plan. It is offered to new customers at once unless "Offer to new customers" is unticked. */
export async function createPlanAction(_: ActionState, form: FormData): Promise<ActionState> {
  const { ctx: c } = await ctx();
  const f = planFields(form);
  if ("error" in f) return { error: f.error };
  // ids of removed plans stay taken (their rows are kept for invoices and history)
  const taken = (await sqlQuery<{ id: string }>("SELECT id FROM plans")).rows.map((r) => r.id);
  const id = newPlanId(f.name, taken);
  const status = form.get("offer") === "on" ? "active" : "inactive";
  await mutate((d) => {
    const sortOrder = f.sortOrder ?? d.plans.reduce((m, p) => Math.max(m, p.id === "enterprise" ? m : p.sortOrder), 0) + 10;
    if (f.highlight) for (const other of d.plans) other.highlight = false;
    const plan = { id, ...f, sortOrder, status, listed: true } as const;
    d.plans.push({ ...plan });
    recordAudit(d, c, { action: "plan.created", entityType: "plan", entityId: id, newValue: { ...planSnapshot(plan), status, sortOrder } });
  });
  revalidatePlans();
  return { ok: true, message: status === "active" ? `${f.name} plan added and offered to new customers.` : `${f.name} plan added. It is not offered until you activate it.` };
}

/** Offers a plan to new customers again, or stops offering it. Organizations on the plan keep it either way. */
export async function setPlanStatusAction(id: PlanId, status: "active" | "inactive"): Promise<ActionState> {
  const { ctx: c } = await ctx();
  if (status === "inactive" && isSystemPlan(id)) return { error: "This plan is used by the platform itself (new registrations, plan fallback or sales contracts) and stays active." };
  const result = await mutate((d): ActionState => {
    const p = d.plans.find((x) => x.id === id);
    if (!p) return { error: "Plan not found." };
    if (p.status === status) return { ok: true, message: "No change." };
    const previous = p.status;
    p.status = status;
    if (status !== "active") p.highlight = false;
    recordAudit(d, c, { action: status === "active" ? "plan.activated" : "plan.deactivated", entityType: "plan", entityId: id, previousValue: { status: previous }, newValue: { status } });
    const on = d.organizations.filter((o) => o.planId === id).length;
    return {
      ok: true,
      message: status === "active"
        ? `${p.name} is offered to new customers again.`
        : `${p.name} is no longer offered to new customers.${on ? ` The ${on} organization${on === 1 ? "" : "s"} on it keep${on === 1 ? "s" : ""} it.` : ""}`,
    };
  });
  revalidatePlans();
  return result;
}

/**
 * Hides a plan from customers (pricing page, Plan & billing) or shows it again. It stays active: administrators still
 * assign it and organizations already on it keep seeing it. This is how the system plans, which cannot be deactivated,
 * are taken off the pricing page (e.g. Enterprise, arranged by sales).
 */
export async function setPlanListedAction(id: PlanId, listed: boolean): Promise<ActionState> {
  const { ctx: c } = await ctx();
  const result = await mutate((d): ActionState => {
    const p = d.plans.find((x) => x.id === id);
    if (!p) return { error: "Plan not found." };
    if (p.listed === listed) return { ok: true, message: "No change." };
    p.listed = listed;
    if (!listed) p.highlight = false;
    recordAudit(d, c, { action: listed ? "plan.listed" : "plan.unlisted", entityType: "plan", entityId: id, previousValue: { listed: !listed }, newValue: { listed } });
    return { ok: true, message: listed ? `${p.name} is shown to customers again.` : `${p.name} is hidden from customers. You can still assign it to organizations.` };
  });
  revalidatePlans();
  return result;
}

/**
 * Removes a plan. A plan nobody is on (or waiting to move to) is deleted; it can be restored from Deleted items.
 * A plan still in use is retired instead: hidden from new customers and from this list, kept for the organizations on it.
 */
export async function removePlanAction(id: PlanId): Promise<ActionState> {
  const { ctx: c } = await ctx();
  if (isSystemPlan(id)) return { error: "This plan is used by the platform itself (new registrations, plan fallback or sales contracts) and cannot be removed." };
  // every organization (deleted ones too, which can be restored), and plan changes already paid or waiting for payment
  const usage = (await sqlQuery<{ orgs: number; billing: number; contracts: number }>(
    `SELECT (SELECT count(*)::int FROM organizations WHERE plan_id = $1 AND is_deleted = false) AS orgs,
            (SELECT count(*)::int FROM billing_accounts WHERE $1 IN (plan_id, pending_plan_id, next_plan_id)) AS billing,
            (SELECT count(*)::int FROM enterprise_contracts WHERE fallback_plan_id = $1 AND status <> 'ended' AND deleted_at IS NULL) AS contracts`,
    [id],
  )).rows[0] ?? { orgs: 0, billing: 0, contracts: 0 };
  const inUse = usage.orgs + usage.billing + usage.contracts > 0;
  const result = await mutate((d): ActionState => {
    const index = d.plans.findIndex((x) => x.id === id);
    if (index < 0) return { error: "Plan not found." };
    const p = d.plans[index]!;
    if (inUse) {
      const previous = p.status;
      p.status = "retired";
      p.highlight = false;
      recordAudit(d, c, { action: "plan.retired", entityType: "plan", entityId: id, previousValue: { status: previous }, newValue: { status: "retired" }, metadata: usage });
      return { ok: true, message: `${p.name} is removed for new customers. It stays with the ${usage.orgs || "organizations"} organization${usage.orgs === 1 ? "" : "s"} already on it.` };
    }
    d.plans.splice(index, 1);
    recordAudit(d, c, { action: "plan.deleted", entityType: "plan", entityId: id, previousValue: planSnapshot(p) });
    return { ok: true, message: `${p.name} plan deleted. You can restore it from Deleted items.` };
  });
  revalidatePlans();
  return result;
}

export async function saveEmailTemplateAction(_: ActionState, form: FormData): Promise<ActionState> {
  const { ctx: c } = await ctx();
  const key = String(form.get("key"));
  const subject = String(form.get("subject") ?? "").slice(0, 200);
  const body = String(form.get("body") ?? "").slice(0, 5000);
  const subjectB = String(form.get("subjectB") ?? "").trim().slice(0, 200);
  const bodyB = String(form.get("bodyB") ?? "").trim().slice(0, 5000);
  if (!subject || !body) return { error: "Subject and body are required." };
  if ((subjectB && !bodyB) || (!subjectB && bodyB)) return { error: "An alternate version needs both a subject and a body." };
  await mutate((d) => {
    const t = d.emailTemplates.find((x) => x.key === key);
    if (!t) return;
    const before = { subject: t.subject, body: t.body, subjectB: t.subjectB ?? null, bodyB: t.bodyB ?? null };
    t.subject = subject;
    t.body = body;
    t.subjectB = subjectB || null;
    t.bodyB = bodyB || null;
    t.updatedAt = new Date().toISOString();
    recordAudit(d, c, { action: "email_template.updated", entityType: "email_template", entityId: key, previousValue: before, newValue: { subject: t.subject, body: t.body, subjectB: t.subjectB, bodyB: t.bodyB }, metadata: { template: t.name } });
  });
  revalidatePath("/admin/email-templates");
  return { ok: true, message: "Template saved." };
}

export async function saveSettingsAction(_: ActionState, form: FormData): Promise<ActionState> {
  const { ctx: c } = await ctx();
  const n = (k: string, min: number, max: number) => Math.min(max, Math.max(min, Number(form.get(k)) || min));
  // 0 = keep forever; otherwise at least 30 days so a typo can't wipe recent history
  const days = (k: string) => { const v = Math.round(Number(form.get(k)) || 0); return v <= 0 ? 0 : Math.min(36500, Math.max(30, v)); };
  const pdfTsaUrl = String(form.get("pdfTsaUrl") ?? "").trim().slice(0, 300);
  if (pdfTsaUrl && !/^https?:\/\/[^\s]+$/i.test(pdfTsaUrl)) return { error: "The time-stamp authority must be an http:// or https:// address, or empty for no time-stamps." };
  await mutate((d) => {
    const prev = { ...d.settings };
    d.settings = {
      platformName: String(form.get("platformName") ?? "AIVEERA").slice(0, 40) || "AIVEERA",
      supportEmail: String(form.get("supportEmail") ?? "").slice(0, 120),
      salesEmail: String(form.get("salesEmail") ?? "sales@aiveera.io").trim().slice(0, 120) || "sales@aiveera.io",
      allowRegistration: form.get("allowRegistration") === "on",
      requireOrgVerification: form.get("requireOrgVerification") === "on",
      requireEmailVerification: form.get("requireEmailVerification") === "on",
      enforceMfaForPrivileged: form.get("enforceMfaForPrivileged") === "on",
      sessionHours: n("sessionHours", 1, 168),
      passwordMinLength: n("passwordMinLength", 8, 64),
      maxFailedLogins: n("maxFailedLogins", 3, 20),
      verifyRateLimitPerMinute: n("verifyRateLimitPerMinute", 5, 10000),
      apiRateLimitPerMinute: n("apiRateLimitPerMinute", 10, 100000),
      notFoundThreshold: n("notFoundThreshold", 3, 1000),
      maintenanceBanner: String(form.get("maintenanceBanner") ?? "").slice(0, 200),
      requireMfaForPlatformAdmins: form.get("requireMfaForPlatformAdmins") === "on",
      retentionAuditDays: days("retentionAuditDays"),
      retentionVerificationDays: days("retentionVerificationDays"),
      retentionEmailDays: days("retentionEmailDays"),
      retentionWebhookDays: days("retentionWebhookDays"),
      retentionDeletedDays: days("retentionDeletedDays"),
      retentionArchive: form.get("retentionArchive") === "on",
      errorAlertsEnabled: form.get("errorAlertsEnabled") === "on",
      pdfSigningEnabled: form.get("pdfSigningEnabled") === "on",
      pdfTsaUrl,
    };
    recordAudit(d, c, { action: "settings.updated", entityType: "settings", previousValue: prev, newValue: d.settings });
  });
  revalidatePath("/", "layout");
  return { ok: true, message: "Platform settings saved." };
}

export async function runRemindersAction(): Promise<ActionState> {
  await ctx();
  const sent = await runExpiryReminders();
  revalidatePath("/admin/outbox");
  return { ok: true, message: `Expiry reminder job finished — ${sent} reminder(s) sent.` };
}

export async function getPlatformCounts() {
  await ctx();
  const db = await getDb();
  return { pendingOrgs: db.organizations.filter((o) => o.verificationStatus === "pending").length, openReports: db.fraudReports.filter((r) => r.status === "open").length };
}

// ------------------------------------------------------------------------------------------- AI credit packs
export async function saveCreditPackAction(existingId: string | null, _: ActionState, form: FormData): Promise<ActionState> {
  const { ctx: c } = await ctx();
  const id = (existingId ?? String(form.get("id") ?? "")).trim().toLowerCase();
  const name = String(form.get("name") ?? "").trim().slice(0, 60);
  const credits = Math.round(Number(form.get("credits")));
  const priceUsd = Math.round(Number(form.get("priceUsd")) * 100) / 100;
  if (!/^[a-z0-9][a-z0-9-]{1,39}$/.test(id)) return { error: "Use 2–40 lowercase letters, numbers or - for the id." };
  if (name.length < 2) return { error: "Enter a name." };
  if (!Number.isFinite(credits) || credits < 1 || credits > 1_000_000) return { error: "Credits must be between 1 and 1,000,000." };
  if (!Number.isFinite(priceUsd) || priceUsd < 0 || priceUsd > 100_000) return { error: "Enter a valid price." };
  const active = form.get("active") === "on";
  return mutate((d): ActionState => {
    const current = d.aiCreditPacks.find((p) => p.id === id);
    if (!existingId && current) return { error: `A pack with id "${id}" already exists.` };
    const now = new Date().toISOString();
    const previous = current ? { name: current.name, credits: current.credits, priceUsd: current.priceUsd, active: current.active } : null;
    if (current) Object.assign(current, { name, credits, priceUsd, active, updatedAt: now });
    else d.aiCreditPacks.push({ id, name, credits, priceUsd, active, sortOrder: (d.aiCreditPacks.length + 1) * 10, updatedAt: now });
    recordAudit(d, c, { action: previous ? "plan.credit_pack_updated" : "plan.credit_pack_created", entityType: "ai_credit_pack", entityId: id, previousValue: previous, newValue: { name, credits, priceUsd, active } });
    return { ok: true, message: previous ? "Top-up saved." : "Top-up added." };
  }).finally(() => revalidatePath("/admin/plans"));
}

export async function runRetentionAction(): Promise<ActionState> {
  const { ctx: c } = await ctx();
  const r = await runRetention(c);
  revalidatePath("/admin", "layout");
  const total = Object.values(r.removed).reduce((a, b) => a + b, 0);
  const detail = Object.entries(r.removed).filter(([, n]) => n).map(([t, n]) => `${n} ${t.replace(/_/g, " ")}`).join(", ");
  const errTables = r.errors ? Object.keys(r.errors) : [];
  if (errTables.length) {
    return { error: `Completed with errors on: ${errTables.join(", ")}.${total ? ` Updated ${detail}.` : ""}` };
  }
  return { ok: true, message: total ? `Removed ${detail}.${r.archives.length ? ` Archived to data/archives (${r.archives.length} file${r.archives.length === 1 ? "" : "s"}).` : ""}` : "Nothing is older than the retention periods." };
}

/** Soft-deletes an organization and its data (typed confirmation required). */
export async function deleteOrganizationAction(orgId: string, _: ActionState, form: FormData): Promise<ActionState> {
  const { ctx: c } = await ctx();
  const db = await getDb();
  const org = db.organizations.find((o) => o.id === orgId);
  if (!org) return { error: "Organization not found." };
  if (String(form.get("confirm") ?? "").trim() !== org.name) return { error: `Type the organization name exactly (${org.name}) to confirm.` };
  try {
    await endSubscription(orgId);
  } catch (error) {
    return { error: `The subscription could not be cancelled, so nothing was deleted. ${(error as Error).message}` };
  }
  await mutate((d) => { deleteOrganization(d, orgId, c); });
  revalidatePath("/admin", "layout");
  redirect(`/admin/organizations?deleted=${encodeURIComponent(org.name)}`);
}

// ------------------------------------------------------------------------------------- enterprise enquiries (AV-48)
export async function setEnquiryStatusAction(id: string, status: EnquiryStatus): Promise<ActionState> {
  await ctx();
  await updateEnquiryStatus(id, status);
  revalidatePath("/admin/enquiries");
  revalidatePath("/admin", "layout");
  return { ok: true, message: "Enquiry updated." };
}

export async function upgradeFromEnquiryAction(enquiryId: string, orgId: string): Promise<ActionState> {
  const res = await setOrgPlanAction(orgId, "enterprise");
  if (res?.error) return res;
  await updateEnquiryStatus(enquiryId, "converted");
  revalidatePath("/admin/enquiries");
  revalidatePath("/admin", "layout");
  return { ok: true, message: "Organization upgraded to Enterprise." };
}

// ------------------------------------------------------------------------------------- platform PDF signing certificate
const platformCertAudit = (c: { id: string; subject: string; issuer: string; serialNumber: string; fingerprint: string; notAfter: string }) => ({
  certificateId: c.id, subject: c.subject, issuer: c.issuer, serialNumber: c.serialNumber, fingerprint: c.fingerprint, notAfter: c.notAfter,
});

/** Uploads the platform's PDF signing certificate (.p12 + password); it signs for every organization without its own (AV-70). */
export async function uploadPlatformPdfCertificateAction(_: ActionState, form: FormData): Promise<ActionState> {
  const { s, ctx: c } = await ctx();
  const file = form.get("file");
  if (!(file instanceof File) || !file.size) return { error: "Choose a .p12 or .pfx certificate file." };
  if (file.size > 100_000) return { error: "The certificate file is too large." };
  const bytes = new Uint8Array(await file.arrayBuffer());
  const password = String(form.get("password") ?? "");
  // read and check the file before taking the database write lock
  let prepared;
  try {
    prepared = preparePdfCertificate(null, bytes, password, s.user.id);
  } catch (e) {
    if (e instanceof SigningCertificateError) return { error: e.message };
    throw e;
  }
  await mutate((d) => {
    const { created, replaced } = installPdfCertificate(d, prepared);
    recordAudit(d, { ...c, organizationId: null }, {
      action: replaced?.source === "uploaded" ? "pdf_certificate.replaced" : "pdf_certificate.uploaded", entityType: "settings", entityId: "pdf_signing",
      previousValue: replaced ? platformCertAudit(replaced) : null, newValue: platformCertAudit(created),
    });
  });
  revalidatePath("/admin/settings");
  return { ok: true, message: "Signing certificate saved. New PDFs are signed with it." };
}

/** Removes the uploaded platform certificate; a generated (self-signed) one signs from the next PDF on. */
export async function removePlatformPdfCertificateAction(): Promise<ActionState> {
  const { ctx: c } = await ctx();
  const removed = await mutate((d) => {
    const current = d.pdfSigningCertificates.find((x) => x.organizationId === null && x.status === "active");
    if (!current || current.source !== "uploaded") return false;
    removePdfCertificate(d, null);
    recordAudit(d, { ...c, organizationId: null }, { action: "pdf_certificate.removed", entityType: "settings", entityId: "pdf_signing", previousValue: platformCertAudit(current) });
    return true;
  });
  revalidatePath("/admin/settings");
  return removed ? { ok: true, message: "Platform certificate removed. A generated certificate signs new PDFs." } : { error: "There is no certificate to remove." };
}

// ------------------------------------------------------------------------------------- enterprise contracts (AV-49)
export async function saveEnterpriseContractAction(orgId: string, _: ActionState, form: FormData): Promise<ActionState> {
  const { s, ctx: c } = await ctx();
  const parsed = contractSchema.safeParse({
    startDate: form.get("startDate"),
    endDate: form.get("endDate"),
    agreedPriceUsd: form.get("agreedPriceUsd"),
    billingCycle: form.get("billingCycle"),
    endAction: form.get("endAction"),
    fallbackPlanId: form.get("fallbackPlanId") || "free",
    notes: form.get("notes") ?? "",
    customCertificateLimit: form.get("customCertificateLimit"),
    customStaffLimit: form.get("customStaffLimit"),
    customAiCreditsMonthly: form.get("customAiCreditsMonthly"),
  });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Check the contract fields." };
  await saveEnterpriseContract(orgId, parsed.data, c, s.user.id);
  revalidatePath(`/admin/organizations/${orgId}`);
  revalidatePath("/app/settings/billing");
  return { ok: true, message: "Enterprise contract saved." };
}

export async function recordManualPaymentAction(orgId: string, _: ActionState, form: FormData): Promise<ActionState> {
  const { s, ctx: c } = await ctx();
  const parsed = manualPaymentSchema.safeParse({
    amountUsd: form.get("amountUsd"),
    paymentRef: form.get("paymentRef") ?? "",
    description: form.get("description"),
    currency: form.get("currency") || undefined,
  });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Check the payment fields." };
  try {
    const tx = await recordManualEnterprisePayment(orgId, parsed.data, c, s.user.id);
    revalidatePath(`/admin/organizations/${orgId}`);
    revalidatePath("/admin/transactions");
    revalidatePath("/app/settings/transactions");
    return {
      ok: true,
      message: `Manual payment recorded (invoice ${tx.invoiceNumber ?? tx.id}).`,
      data: { txId: tx.id, invoiceNumber: tx.invoiceNumber },
    };
  } catch (error) {
    return { error: (error as Error).message };
  }
}


