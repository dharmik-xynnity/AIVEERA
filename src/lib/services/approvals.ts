import type { ApprovalPolicy, ApprovalRequest, BulkJob, Certificate, Database, Organization, User } from "@/lib/types";
import { hasPermission } from "@/lib/auth/rbac";
import { appUrl } from "@/lib/utils";
import { recordAudit, type ActorContext } from "./audit";
import { queueEmail } from "./mail";
import { notifyUsersTx } from "./notifications";

/**
 * Approval before issuing (AV-75). When an organization switches it on, issuing a certificate (or a bulk batch) does
 * not seal or email it: the certificate waits in pending_approval until someone with certificates.approve, other than
 * the person who asked, approves it. Rejected certificates go back to draft with the approver's comment.
 *
 * This module holds the policy and the request side; decisions are in approval-queue.ts.
 */

export const APPROVAL_OFF: ApprovalPolicy = { mode: "off", templateIds: [] };

export function approvalPolicy(org: Pick<Organization, "settings">): ApprovalPolicy {
  const policy = org.settings.approval;
  if (!policy || !["all", "bulk", "templates"].includes(policy.mode)) return APPROVAL_OFF;
  return { mode: policy.mode, templateIds: Array.isArray(policy.templateIds) ? policy.templateIds : [] };
}

/** Whether issuing this certificate (or batch) has to be approved first. */
export function needsApproval(org: Pick<Organization, "settings">, what: { bulk: boolean; templateId: string }) {
  const policy = approvalPolicy(org);
  if (policy.mode === "all") return true;
  if (policy.mode === "bulk") return what.bulk;
  if (policy.mode === "templates") return policy.templateIds.includes(what.templateId);
  return false;
}

/** The user's membership in the organization allows approving (org admins always can). */
export function canApprove(db: Database, user: Pick<User, "id">, organizationId: string) {
  const membership = db.memberships.find((m) => m.userId === user.id && m.organizationId === organizationId && m.status === "active");
  if (!membership) return false;
  return hasPermission({ role: membership.role, permissions: membership.permissions }, "certificates.approve");
}

/** Active people of the organization who can approve, except `exceptUserId` (the requester). */
export function approversFor(db: Database, organizationId: string, exceptUserId: string | null) {
  return db.users.filter((user) => user.status === "active" && user.role !== "super_admin" && user.id !== exceptUserId && canApprove(db, user, organizationId));
}

export function newRequest(ctx: ActorContext, sendEmail: boolean, batchId: string | null = null): ApprovalRequest {
  return {
    requestedBy: ctx.user?.id ?? "api", requestedAt: new Date().toISOString(), sendEmail,
    decision: null, decidedBy: null, decidedAt: null, comment: null, batchId,
  };
}

/** Name of whoever asked: a user, or the API. */
export function requesterName(db: Database, request: Pick<ApprovalRequest, "requestedBy">) {
  if (request.requestedBy === "api") return "API";
  return db.users.find((user) => user.id === request.requestedBy)?.name ?? "Unknown user";
}

export function certificateLabel(cert: Pick<Certificate, "certificateNumber" | "recipientName">) {
  return `${cert.certificateNumber} (${cert.recipientName})`;
}

export function batchLabel(db: Database, job: Pick<BulkJob, "id" | "templateId">) {
  const template = db.templates.find((t) => t.id === job.templateId)?.name;
  return template ? `${template} · ${job.id}` : job.id;
}

/** In-app message and email to every approver. */
export function notifyApproversTx(db: Database, org: Organization, request: ApprovalRequest, item: { count: number; label: string }) {
  const requester = requesterName(db, request);
  const approvers = approversFor(db, org.id, request.requestedBy);
  notifyUsersTx(db, approvers.map((user) => user.id), {
    organizationId: org.id, kind: "approval.requested", title: "Approval requested",
    detail: `${requester} · ${item.count} · ${item.label}`, href: "/app/approvals",
  });
  for (const user of approvers) {
    queueEmail(db, "approval_requested", user.email, {
      name: user.name, requester, count: String(item.count), item: item.label, organization: org.name, link: `${appUrl()}/app/approvals`,
    }, org);
  }
  return approvers.length;
}

/** In-app message and email to the person who asked, after a decision. */
export function notifyRequesterTx(db: Database, org: Organization, request: ApprovalRequest, approver: string, item: { count: number; label: string; href: string }) {
  const user = db.users.find((u) => u.id === request.requestedBy && u.status === "active");
  if (!user) return;
  const approved = request.decision === "approved";
  notifyUsersTx(db, [user.id], {
    organizationId: org.id, kind: approved ? "approval.approved" : "approval.rejected", title: approved ? "Approval granted" : "Approval rejected",
    detail: [approver, item.label, request.comment].filter(Boolean).join(" · "), href: item.href,
  });
  queueEmail(db, approved ? "approval_approved" : "approval_rejected", user.email, {
    name: user.name, approver, count: String(item.count), item: item.label, organization: org.name, comment: request.comment || "—", link: `${appUrl()}${item.href}`,
  }, org);
}

/**
 * Puts a draft certificate in pending_approval instead of issuing it. A certificate of a bulk batch (batchId) is
 * approved with its batch: its request is recorded and notified once per batch (requestBatchApprovalTx).
 */
export function requestCertificateApprovalTx(db: Database, ctx: ActorContext, org: Organization, cert: Certificate, opts: { sendEmail: boolean; batchId?: string | null }) {
  const previous = cert.status;
  cert.status = "pending_approval";
  cert.approval = newRequest(ctx, opts.sendEmail, opts.batchId ?? null);
  cert.updatedAt = cert.approval.requestedAt;
  if (opts.batchId) return cert;
  recordAudit(db, ctx, {
    action: "certificate.approval_requested", entityType: "certificate", entityId: cert.id, certificateNumber: cert.certificateNumber,
    organizationId: org.id, previousValue: { status: previous }, newValue: { status: "pending_approval", sendEmail: opts.sendEmail },
  });
  notifyApproversTx(db, org, cert.approval, { count: 1, label: certificateLabel(cert) });
  return cert;
}

/** Records the approval request of a whole batch once its certificates are created. */
export function requestBatchApprovalTx(db: Database, ctx: ActorContext, org: Organization, job: BulkJob) {
  const count = db.certificates.filter((c) => c.batchId === job.id && c.status === "pending_approval").length;
  job.approval = newRequest(ctx, job.options.sendEmail, job.id);
  if (!count) {
    job.approval = null;
    return 0;
  }
  recordAudit(db, ctx, {
    action: "certificate.approval_requested", entityType: "job", entityId: job.id, organizationId: org.id,
    newValue: { status: "pending_approval", certificates: count, sendEmail: job.options.sendEmail },
  });
  notifyApproversTx(db, org, job.approval, { count, label: batchLabel(db, job) });
  return count;
}

/** Bulk batches whose certificates are all created and wait for a decision (or were approved but not all issued yet). */
export function pendingBatches(db: Database, organizationId: string) {
  return db.jobs
    .filter((job) => job.organizationId === organizationId && job.approval && job.approval.decision !== "rejected" && (job.status === "completed" || job.status === "failed" || job.status === "scheduled"))
    .map((job) => ({ job, pending: db.certificates.filter((c) => c.batchId === job.id && c.status === "pending_approval" && c.approval?.batchId === job.id) }))
    .filter((entry) => entry.pending.length > 0);
}

/** Certificates waiting for approval on their own (not as part of a batch). */
export function pendingCertificates(db: Database, organizationId: string) {
  return db.certificates.filter((c) => c.organizationId === organizationId && c.status === "pending_approval" && !c.approval?.batchId);
}

/** Number of requests waiting for a decision (for the navigation badge). */
export function pendingApprovalCount(db: Database, organizationId: string) {
  return pendingCertificates(db, organizationId).length + pendingBatches(db, organizationId).filter((b) => !b.job.approval?.decision).length;
}
