import { agentAvailable } from "@/lib/ai/agents";
import type { Database, Organization, User } from "@/lib/types";
import { hasPermission } from "@/lib/auth/rbac";
import { hasFeature, issuanceBlockReason } from "@/lib/services/plans";
import { approvalPolicy } from "@/lib/services/approvals";
import { slotHints } from "@/lib/services/signatures";

export function certificateFormProps(db: Database, org: Organization, user: User) {
  return {
    templates: db.templates
      .filter((t) => t.organizationId === org.id && t.status === "active")
      .map((t) => ({ id: t.id, name: t.name, type: t.type, design: t.design, signatures: slotHints(db, org.id, t.design) })),
    categories: db.categories.filter((c) => c.active).map((c) => ({ slug: c.slug, name: c.name })),
    org: { name: org.name, logo: org.logo },
    recipients: db.recipients
      .filter((r) => r.organizationId === org.id)
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((r) => ({ id: r.id, name: r.name, email: r.email, externalId: r.externalId })),
    groups: (db.recipientGroups ?? [])
      .filter((g) => g.organizationId === org.id)
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((g) => ({ id: g.id, name: g.name, recipientIds: g.recipientIds, childGroupIds: g.childGroupIds ?? [] })),
    issueBlocked: issuanceBlockReason(db, org),
    canIssue: hasPermission(user, "certificates.issue"),
    /** "Write with AI" for title and description (Admin → AI configuration) */
    aiWriting: agentAvailable(db, "certificate-writer"),
    emailEnabled: hasFeature(db, org, "email_delivery"),
    /** approval before issuing (AV-75) */
    approval: approvalPolicy(org),
  };
}
