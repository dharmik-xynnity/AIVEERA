import type { AuditLog, Database, User } from "@/lib/types";
import { newId } from "@/lib/crypto";
import { getClientInfo, type ClientInfo } from "@/lib/security";

export interface ActorContext {
  user: Pick<User, "id" | "name"> | null;
  organizationId: string | null;
  client: Pick<ClientInfo, "ipAnonymized" | "userAgent"> | null;
}

export async function actorContext(user: Pick<User, "id" | "name" | "organizationId"> | null): Promise<ActorContext> {
  let client: ActorContext["client"] = null;
  try {
    client = await getClientInfo();
  } catch {
    client = null;
  }
  return { user: user ? { id: user.id, name: user.name } : null, organizationId: user?.organizationId ?? null, client };
}

/** Append-only audit trail (SRS §26). There is intentionally no update/delete API for audit records. */
export function recordAudit(
  db: Database,
  ctx: ActorContext,
  entry: {
    action: string;
    entityType: string;
    entityId?: string | null;
    certificateNumber?: string | null;
    organizationId?: string | null;
    previousValue?: unknown;
    newValue?: unknown;
    metadata?: Record<string, unknown> | null;
  },
) {
  const log: AuditLog = {
    id: newId("aud"),
    userId: ctx.user?.id ?? null,
    userName: ctx.user?.name ?? null,
    organizationId: entry.organizationId ?? ctx.organizationId,
    action: entry.action,
    entityType: entry.entityType,
    entityId: entry.entityId ?? null,
    certificateNumber: entry.certificateNumber ?? null,
    ipAddress: ctx.client?.ipAnonymized ?? null,
    userAgent: ctx.client?.userAgent ?? null,
    previousValue: entry.previousValue ?? null,
    newValue: entry.newValue ?? null,
    metadata: entry.metadata ?? null,
    createdAt: new Date().toISOString(),
  };
  db.newAuditLogs.push(log);
  return log;
}

export const AUDIT_ACTION_LABELS: Record<string, string> = {
  "ai.settings_updated": "AI settings changed",
  "ai.provider_created": "AI provider added",
  "ai.provider_updated": "AI provider updated",
  "ai.provider_deleted": "AI provider removed",
  "ai.agent_created": "AI agent added",
  "ai.agent_updated": "AI agent updated",
  "ai.agent_deleted": "AI agent removed",
  "ai.design_assist": "AI design assistant used",
  "ai.design_import": "Design imported with AI",
  "ai.translate_design": "Design translated with AI",
  "ai.write_text": "Wording written with AI",
  "ai.bulk_mapping": "AI column mapping",
  "ai.ask_data": "Data question answered by AI",
  "ai.audit_explain": "Audit explained by AI",
  "ai.tag_template": "Template details suggested by AI",
  "ai.fraud_triage": "Fraud report analyzed by AI",
  "ai.org_review": "Organization reviewed by AI",
  "ai.email_write": "Email drafted with AI",
  "ai.price_updated": "AI model price updated",
  "ai.price_deleted": "AI model price removed",
  "organization.ai_credits_changed": "Extra AI credits changed",
  "settings.payment_provider_saved": "Payment provider keys saved",
  "settings.payment_provider_selected": "Payment provider selected",
  "billing.ai_credits_purchased": "AI credit top-up bought",
  "plan.credit_pack_created": "AI credit top-up added",
  "plan.credit_pack_updated": "AI credit top-up updated",
  "ai.credits_low_notified": "AI credits low warning sent",
  "organization.deleted": "Organization deleted",
  "organization.exported": "Organization data exported",
  "system.retention_run": "Data retention job ran",
  "country.created": "Country added",
  "country.updated": "Country renamed",
  "country.shown": "Country shown in dropdowns",
  "country.hidden": "Country hidden from dropdowns",
  "country.deleted": "Country deleted",
  "legal.draft_created": "Legal document draft created",
  "legal.draft_updated": "Legal document draft updated",
  "legal.draft_deleted": "Legal document draft deleted",
  "legal.published": "Legal document published",
  "legal.terms_accepted": "Terms & Conditions accepted",
  "certificate.created": "Certificate created",
  "certificate.updated": "Draft updated",
  "certificate.issued": "Certificate issued",
  "certificate.downloaded": "Certificate downloaded",
  "certificate.verified": "Certificate verified",
  "certificate.revoked": "Certificate revoked",
  "certificate.replaced": "Certificate replaced",
  "certificate.suspended": "Certificate suspended",
  "certificate.reinstated": "Certificate reinstated",
  "certificate.email_sent": "Certificate email sent",
  "certificate.draft_deleted": "Draft deleted",
  "certificate.approval_requested": "Approval requested",
  "certificate.approved": "Certificate approved",
  "certificate.rejected": "Certificate rejected",
  "certificate.scheduled": "Certificate scheduled",
  "certificate.rescheduled": "Certificate rescheduled",
  "schedule.created": "Schedule created",
  "schedule.resumed": "Schedule resumed",
  "schedule.ran": "Scheduled issuance ran",
  "schedule.paused": "Schedule paused",
  "schedule.canceled": "Schedule canceled",
  "certificate.signature_requested": "Signatures requested",
  "certificate.signed": "Certificate signed",
  "certificate.signatory_replaced": "Signatory replaced",
  "certificate.signing_cancelled": "Signing cancelled",
  "signatory.created": "Signatory added",
  "signatory.updated": "Signatory updated",
  "signatory.deleted": "Signatory removed",
  "signatory.reminded": "Signatory reminded",
  "template.created": "Template created",
  "template.updated": "Template updated",
  "template.archived": "Template archived",
  "organization.registered": "Organization registered",
  "organization.updated": "Organization updated",
  "organization.verified": "Organization verified",
  "organization.rejected": "Organization rejected",
  "organization.suspended": "Organization suspended",
  "organization.plan_changed": "Plan changed",
  "organization.contract_saved": "Enterprise contract saved",
  "organization.contract_ended": "Enterprise contract ended",
  "organization.contract_renewal_due": "Enterprise contract renewal due",
  "organization.manual_payment": "Manual payment recorded",
  "branding.updated": "Branding updated",
  "credential_key.created": "Credential signing key created",
  "credential_key.rotated": "Credential signing key rotated",
  "pdf_certificate.uploaded": "PDF signing certificate uploaded",
  "pdf_certificate.replaced": "PDF signing certificate replaced",
  "pdf_certificate.removed": "PDF signing certificate removed",
  "user.login": "Signed in",
  "user.login_failed": "Failed sign-in",
  "user.logout": "Signed out",
  "user.registered": "User registered",
  "user.password_reset": "Password reset",
  "user.mfa_enabled": "MFA enabled",
  "user.mfa_disabled": "MFA disabled",
  "user.suspended": "User suspended",
  "user.activated": "User activated",
  "staff.invited": "Staff invited",
  "staff.updated": "Staff permissions updated",
  "staff.removed": "Staff removed",
  "apikey.created": "API key created",
  "apikey.revoked": "API key revoked",
  "webhook.created": "Webhook created",
  "webhook.deleted": "Webhook deleted",
  "bulk.started": "Bulk issuance started",
  "bulk.completed": "Bulk issuance completed",
  "recipient.created": "Recipient created",
  "recipient.updated": "Recipient updated",
  "settings.updated": "Platform settings updated",
  "plan.updated": "Plan updated",
  "plan.created": "Plan added",
  "plan.activated": "Plan offered to new customers",
  "plan.deactivated": "Plan no longer offered",
  "plan.retired": "Plan removed (kept for current subscribers)",
  "plan.deleted": "Plan deleted",
  "plan.listed": "Plan shown to customers",
  "plan.unlisted": "Plan hidden from customers",
  "category.updated": "Category updated",
  "category.created": "Category created",
  "user.updated": "Profile updated",
  "webhook.updated": "Webhook updated",
  "email_template.updated": "Email template updated",
  "fraud.updated": "Fraud report updated",
  "recipient.account_created": "Recipient account created",
  "recipient.login": "Recipient signed in",
  "recipient.profile_updated": "Recipient profile updated",
  "recipient.certificate_hidden": "Certificate hidden from recipient profile",
  "recipient.certificate_shown": "Certificate shown on recipient profile",
  "recipient.email_claim_requested": "Recipient email confirmation sent",
  "recipient.email_added": "Recipient email added",
  "recipient.email_removed": "Recipient email removed",
  "recipient.primary_email_changed": "Recipient primary email changed",
  "recipient.accounts_merged": "Recipient accounts merged",
  "recipient.data_exported": "Recipient data exported",
  "recipient.account_deleted": "Recipient account deleted",
  "lms.integration_created": "LMS connection added",
  "lms.integration_updated": "LMS connection updated",
  "lms.integration_deleted": "LMS connection removed",
  "lms.course_added": "LMS course added",
  "lms.course_updated": "LMS course mapping updated",
  "lms.course_removed": "LMS course removed",
  "lms.certificate_issued": "Certificate issued by LMS integration",
  "lms.issue_failed": "LMS certificate could not be issued",
  "lms.issue_retried": "LMS certificate retried",
};
