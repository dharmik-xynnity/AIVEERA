import { recordAudit, type ActorContext } from "@/lib/services/audit";
import type { Database } from "@/lib/types";

/**
 * Organization offboarding.
 *  - exportOrganization: a complete, portable copy of an organization's data (GDPR access / portability),
 *    without secrets (password hashes, MFA secrets, API key hashes, webhook secrets).
 *  - deleteOrganization: soft-deletes an organization and its data (deleted_at is set on every row, see
 *    db/postgres/017_soft_delete.sql). Certificate numbers are retired so they are never issued again. Logs (audit,
 *    verification, email, webhook delivery) keep their links, so the organization can be restored from the database.
 */

/** Everything except the logs, which the caller adds from exportLogs() (src/lib/db/logs.ts). */
export function exportOrganization(db: Database, orgId: string) {
  const org = db.organizations.find((o) => o.id === orgId);
  if (!org) throw new Error("Organization not found.");
  const memberIds = new Set([
    ...db.users.filter((u) => u.organizationId === orgId).map((u) => u.id),
    ...(db.memberships ?? []).filter((m) => m.organizationId === orgId).map((m) => m.userId),
  ]);
  return {
    format: "aiveera-organization-export",
    version: 1,
    exportedAt: new Date().toISOString(),
    organization: org,
    users: db.users.filter((u) => memberIds.has(u.id)).map((u) => ({
      id: u.id, name: u.name, email: u.email, role: u.role, status: u.status, permissions: u.permissions, emailVerified: u.emailVerified,
      mfaEnabled: u.mfaEnabled, lastLoginAt: u.lastLoginAt, createdAt: u.createdAt,
    })),
    memberships: (db.memberships ?? []).filter((m) => m.organizationId === orgId),
    templates: db.templates.filter((t) => t.organizationId === orgId),
    recipients: db.recipients.filter((r) => r.organizationId === orgId),
    recipientGroups: (db.recipientGroups ?? []).filter((g) => g.organizationId === orgId),
    certificates: db.certificates.filter((c) => c.organizationId === orgId),
    bulkJobs: db.jobs.filter((j) => j.organizationId === orgId),
    apiKeys: db.apiKeys.filter((k) => k.organizationId === orgId).map(({ keyHash: _hash, ...k }) => k),
    webhooks: db.webhooks.filter((w) => w.organizationId === orgId).map(({ secret: _secret, ...w }) => w),
    aiUsage: db.aiOrgUsage.filter((u) => u.organizationId === orgId),
    aiCreditPurchases: db.aiCreditPurchases.filter((p) => p.organizationId === orgId),
  };
}

export interface DeletionSummary {
  certificates: number;
  recipients: number;
  templates: number;
  usersDeleted: number;
  usersKept: number;
}

/** Soft-deletes an organization and everything it owns (call inside mutate()). */
export function deleteOrganization(db: Database, orgId: string, actor: ActorContext): DeletionSummary {
  const org = db.organizations.find((o) => o.id === orgId);
  if (!org) throw new Error("Organization not found.");
  const isOrg = (x: { organizationId?: string | null }) => x.organizationId === orgId;

  // certificates: retire their numbers so they can never be reissued, then remove them
  const certs = db.certificates.filter(isOrg);
  const certIds = new Set(certs.map((c) => c.id));
  const retired = new Set(db.retiredNumbers);
  for (const c of certs) if (!retired.has(c.certificateNumber)) db.retiredNumbers.push(c.certificateNumber);
  db.certificates = db.certificates.filter((c) => !isOrg(c));
  for (const c of db.certificates) {
    if (c.replacedById && certIds.has(c.replacedById)) c.replacedById = null;
    if (c.replacesId && certIds.has(c.replacesId)) c.replacesId = null;
  }

  // people: users who only belong to this organization are deleted; members of other organizations move there
  const otherMembership = (userId: string) => (db.memberships ?? []).find((m) => m.userId === userId && m.organizationId !== orgId && m.status === "active");
  const deletedUsers = new Set<string>();
  let usersKept = 0;
  for (const u of db.users) {
    if (u.role === "super_admin") continue;
    const belongs = u.organizationId === orgId || (db.memberships ?? []).some((m) => m.userId === u.id && m.organizationId === orgId);
    if (!belongs) continue;
    const other = otherMembership(u.id);
    if (other) {
      if (u.organizationId === orgId) u.organizationId = other.organizationId;
      usersKept += 1;
    } else {
      deletedUsers.add(u.id);
    }
  }
  db.users = db.users.filter((u) => !deletedUsers.has(u.id));
  db.tokens = db.tokens.filter((t) => !deletedUsers.has(t.userId));
  db.memberships = (db.memberships ?? []).filter((m) => m.organizationId !== orgId && !deletedUsers.has(m.userId));

  const summary: DeletionSummary = {
    certificates: certs.length,
    recipients: db.recipients.filter(isOrg).length,
    templates: db.templates.filter(isOrg).length,
    usersDeleted: deletedUsers.size,
    usersKept,
  };

  // organization-owned records
  db.templates = db.templates.filter((t) => !isOrg(t));
  db.recipients = db.recipients.filter((r) => !isOrg(r));
  db.recipientGroups = (db.recipientGroups ?? []).filter((g) => !isOrg(g));
  db.jobs = db.jobs.filter((j) => !isOrg(j));
  db.apiKeys = db.apiKeys.filter((k) => !isOrg(k));
  db.webhooks = db.webhooks.filter((w) => !isOrg(w));
  db.aiOrgUsage = db.aiOrgUsage.filter((u) => !isOrg(u));
  db.aiCreditPurchases = db.aiCreditPurchases.filter((p) => !isOrg(p));
  db.pdfSigningCertificates = (db.pdfSigningCertificates ?? []).filter((c) => !isOrg(c));
  db.lmsIssuances = (db.lmsIssuances ?? []).filter((i) => !isOrg(i));
  db.lmsCourses = (db.lmsCourses ?? []).filter((c) => !isOrg(c));
  db.lmsIntegrations = (db.lmsIntegrations ?? []).filter((i) => !isOrg(i));

  // sign-in domains are released, so another organization can verify them

  db.organizations = db.organizations.filter((o) => o.id !== orgId);
  recordAudit(db, { ...actor, organizationId: null }, {
    action: "organization.deleted", entityType: "organization", entityId: orgId,
    previousValue: { name: org.name, orgCode: org.orgCode, planId: org.planId },
    metadata: { ...summary },
  });
  return summary;
}
