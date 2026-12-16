import type { BuiltinPlanId, Database, Organization, Plan, PlanFeature, PlanId } from "@/lib/types";

export function getPlan(db: Database, org: Pick<Organization, "planId">): Plan {
  return db.plans.find((p) => p.id === org.planId) ?? db.plans.find((p) => p.id === "free") ?? db.plans[0];
}

/* ---------- plan lifecycle (Admin → Plans) ----------
 * A plan's status only decides who may *choose* it. An organization already on a plan keeps it, with its limits and
 * features, and may renew it or switch its billing cycle, whatever the status. */

/** Plans the platform depends on: every new registration starts on "free", and "enterprise" carries sales contracts. */
export const SYSTEM_PLANS: readonly BuiltinPlanId[] = ["free", "enterprise"];
export const isSystemPlan = (id: PlanId) => (SYSTEM_PLANS as readonly string[]).includes(id);

/** The built-in tiers, lowest first (template-library access is expressed in these). */
export const BUILTIN_PLANS: readonly BuiltinPlanId[] = ["free", "professional", "business", "enterprise"];
export const isBuiltinPlan = (id: PlanId): id is BuiltinPlanId => (BUILTIN_PLANS as readonly string[]).includes(id);

export function sortPlans<T extends Pick<Plan, "sortOrder" | "id">>(plans: T[]): T[] {
  return [...plans].sort((a, b) => a.sortOrder - b.sortOrder || a.id.localeCompare(b.id));
}

/**
 * The plans to show a customer: active plans that are not hidden from customers, plus the organization's own plan
 * whatever its status (so it can see and renew what it has). The public pricing page passes no organization.
 */
export function offeredPlans(db: Database, currentPlanId?: PlanId | null): Plan[] {
  return sortPlans(db.plans.filter((p) => (p.status === "active" && p.listed) || (currentPlanId != null && p.id === currentPlanId)));
}

/** The plans an administrator can move an organization to: every active plan, hidden ones included, and its own plan. */
export function assignablePlans(db: Database, currentPlanId?: PlanId | null): Plan[] {
  return sortPlans(db.plans.filter((p) => p.status === "active" || (currentPlanId != null && p.id === currentPlanId)));
}

/**
 * Why the organization may not choose this plan, or null when it may. Organizations on the plan may always keep it;
 * others may choose active plans only.
 */
export function planChoiceError(db: Database, org: Pick<Organization, "planId">, planId: PlanId): string | null {
  const plan = db.plans.find((p) => p.id === planId);
  if (!plan) return "That plan is no longer available.";
  if (plan.status !== "active" && org.planId !== planId) return `The ${plan.name} plan is no longer offered. Choose another plan.`;
  return null;
}

/**
 * The built-in tier a plan counts as (0 = free … 3 = enterprise): a built-in plan is its own tier, an added plan
 * counts as the highest built-in plan placed at or before it.
 */
export function planTier(db: Pick<Database, "plans">, planId: PlanId): number {
  if (isBuiltinPlan(planId)) return BUILTIN_PLANS.indexOf(planId);
  const plan = db.plans.find((p) => p.id === planId);
  if (!plan) return 0;
  let tier = 0;
  for (const [i, id] of BUILTIN_PLANS.entries()) {
    const builtin = db.plans.find((p) => p.id === id);
    if (builtin && builtin.sortOrder <= plan.sortOrder) tier = i;
  }
  return tier;
}

/** A unique id for a new plan, from its name ("Growth Plus" → "growth-plus", or "growth-plus-2" when taken). */
export function newPlanId(name: string, taken: Iterable<string>): PlanId {
  const used = new Set(taken);
  const base = name.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 32).replace(/-+$/, "") || "plan";
  if (!used.has(base)) return base;
  for (let n = 2; ; n++) if (!used.has(`${base}-${n}`)) return `${base}-${n}`;
}

export function hasFeature(db: Database, org: Pick<Organization, "planId">, feature: PlanFeature) {
  return getPlan(db, org).features.includes(feature);
}

export function monthlyIssued(db: Database, orgId: string, now = new Date()) {
  const prefix = now.toISOString().slice(0, 7);
  return db.certificates.filter(
    (c) => c.organizationId === orgId && c.issuedTimestamp && c.issuedTimestamp.startsWith(prefix),
  ).length;
}

export function effectiveCertificateLimit(db: Database, org: Pick<Organization, "planId" | "customCertificateLimit">): number {
  if (org.planId === "enterprise" && org.customCertificateLimit != null) return org.customCertificateLimit;
  return getPlan(db, org).certificateLimit;
}

export function effectiveStaffLimit(db: Database, org: Pick<Organization, "planId" | "customStaffLimit">): number {
  if (org.planId === "enterprise" && org.customStaffLimit != null) return org.customStaffLimit;
  return getPlan(db, org).staffLimit;
}

export function remainingQuota(db: Database, org: Organization) {
  const limit = effectiveCertificateLimit(db, org);
  if (limit < 0) return Infinity;
  return Math.max(0, limit - monthlyIssued(db, org.id));
}

export function staffCount(db: Database, orgId: string) {
  const ids = new Set<string>();
  for (const membership of db.memberships ?? []) {
    if (membership.organizationId === orgId) ids.add(membership.userId);
  }
  for (const user of db.users) {
    if (user.organizationId === orgId) ids.add(user.id);
  }
  return ids.size;
}

/** Business rule: only verified organizations may issue when the platform restriction is enabled. */
export function issuanceBlockReason(db: Database, org: Organization, count = 1): string | null {
  if (org.verificationStatus === "suspended") return "Your organization is suspended. Contact platform support.";
  if (org.verificationStatus === "rejected") return "Your organization verification was rejected.";
  if (db.settings.requireOrgVerification && org.verificationStatus !== "verified")
    return "Your organization is pending verification. You can prepare drafts; issuing unlocks once an administrator approves your organization.";
  const remaining = remainingQuota(db, org);
  if (remaining < count)
    return `Monthly certificate limit reached for the ${getPlan(db, org).name} plan (${remaining} remaining). Upgrade your plan to issue more.`;
  return null;
}
