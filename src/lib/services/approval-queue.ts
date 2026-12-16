import type { BulkJob, Certificate, Database, Organization } from "@/lib/types";
import { mutate } from "@/lib/db/store";
import { recordAudit, type ActorContext } from "./audit";
import { batchLabel, canApprove, certificateLabel, notifyRequesterTx, requesterName } from "./approvals";
import { dispatchIssued, publicCertificatePayload, ServiceError } from "./certificates";
import { issuanceBlockReason } from "./plans";
import { notifyBatchSignatoriesTx, releaseTx } from "./signatures";
import { dispatchWebhook } from "./webhooks";

/**
 * Decisions on approval requests (AV-75). Approving issues the certificates (seal, credential, email, webhooks), or,
 * when the design has signature slots (AV-77), sends them for signing;
 * rejecting puts them back in draft with the approver's comment. Both are recorded in the audit log and the person who
 * asked is told in the app and by email. Nobody can approve a request they made themselves.
 */

const COMMENT_MAX = 1000;

function decider(db: Database, ctx: ActorContext, org: Organization) {
  if (!ctx.user || !canApprove(db, ctx.user, org.id)) throw new ServiceError("You don't have permission to approve certificates.");
  return ctx.user;
}

function cleanComment(comment: string | null | undefined) {
  const text = (comment ?? "").trim().slice(0, COMMENT_MAX);
  return text || null;
}

function pendingSingle(db: Database, org: Organization, certId: string) {
  const cert = db.certificates.find((c) => c.id === certId && c.organizationId === org.id);
  if (!cert) throw new ServiceError("Certificate not found");
  if (cert.status !== "pending_approval" || !cert.approval) throw new ServiceError("This certificate is not waiting for approval.");
  if (cert.approval.batchId) throw new ServiceError("This certificate is approved with its bulk batch.");
  return cert as Certificate & { approval: NonNullable<Certificate["approval"]> };
}

export function approveCertificateTx(db: Database, ctx: ActorContext, org: Organization, certId: string, comment?: string | null) {
  const user = decider(db, ctx, org);
  const cert = pendingSingle(db, org, certId);
  if (cert.approval.requestedBy === user.id) throw new ServiceError("You asked for this approval, so someone else has to approve it.");
  const isFutureScheduled = Boolean(cert.scheduledFor && cert.scheduledFor > new Date().toISOString());
  const block = isFutureScheduled ? null : issuanceBlockReason(db, org);
  if (block) throw new ServiceError(block);
  if (cert.replacesId) {
    const original = db.certificates.find((c) => c.id === cert.replacesId);
    if (original?.status === "replaced") throw new ServiceError("The original certificate has already been replaced. Reject this request instead.");
  }
  const request = cert.approval;
  request.decision = "approved";
  request.decidedBy = user.id;
  request.decidedAt = new Date().toISOString();
  request.comment = cleanComment(comment);
  if (isFutureScheduled) {
    cert.status = "scheduled";
    cert.updatedAt = request.decidedAt;
    recordAudit(db, ctx, {
      action: "certificate.approved", entityType: "certificate", entityId: cert.id, certificateNumber: cert.certificateNumber, organizationId: org.id,
      previousValue: { status: "pending_approval" }, newValue: { status: "scheduled", scheduledFor: cert.scheduledFor, comment: request.comment },
      metadata: { requestedBy: requesterName(db, request), requestedAt: request.requestedAt },
    });
    notifyRequesterTx(db, org, request, user.name, { count: 1, label: certificateLabel(cert), href: "/app/scheduled" });
    return { cert, replaced: null, scheduled: true };
  }
  recordAudit(db, ctx, {
    action: "certificate.approved", entityType: "certificate", entityId: cert.id, certificateNumber: cert.certificateNumber, organizationId: org.id,
    previousValue: { status: "pending_approval" }, newValue: { status: "issued", comment: request.comment },
    metadata: { requestedBy: requesterName(db, request), requestedAt: request.requestedAt },
  });
  const replaced = releaseTx(db, ctx, org, cert, request.sendEmail);
  notifyRequesterTx(db, org, request, user.name, { count: 1, label: certificateLabel(cert), href: `/app/certificates/${cert.id}` });
  return { cert, replaced, scheduled: false };
}

export function rejectCertificateTx(db: Database, ctx: ActorContext, org: Organization, certId: string, comment: string) {
  const user = decider(db, ctx, org);
  const text = cleanComment(comment);
  if (!text || text.length < 3) throw new ServiceError("Say why it is rejected (at least 3 characters).");
  const cert = pendingSingle(db, org, certId);
  const request = cert.approval;
  cert.status = "draft";
  cert.scheduledFor = null;
  request.decision = "rejected";
  request.decidedBy = user.id;
  request.decidedAt = new Date().toISOString();
  request.comment = text;
  cert.updatedAt = request.decidedAt;
  recordAudit(db, ctx, {
    action: "certificate.rejected", entityType: "certificate", entityId: cert.id, certificateNumber: cert.certificateNumber, organizationId: org.id,
    previousValue: { status: "pending_approval" }, newValue: { status: "draft", comment: text },
    metadata: { requestedBy: requesterName(db, request), requestedAt: request.requestedAt },
  });
  notifyRequesterTx(db, org, request, user.name, { count: 1, label: certificateLabel(cert), href: `/app/certificates/${cert.id}` });
  return cert;
}

function batchJob(db: Database, org: Organization, jobId: string) {
  const job = db.jobs.find((j) => j.id === jobId && j.organizationId === org.id);
  if (!job || !job.approval) throw new ServiceError("This batch does not need approval.");
  if (job.status !== "completed" && job.status !== "failed" && job.status !== "scheduled") throw new ServiceError("The batch is still being created. Try again when it has finished.");
  return job as BulkJob & { approval: NonNullable<BulkJob["approval"]> };
}

const batchPending = (db: Database, job: BulkJob) => db.certificates.filter((c) => c.batchId === job.id && c.status === "pending_approval" && c.approval?.batchId === job.id);

/**
 * Approves a batch (or, after an interruption, continues issuing an approved one). Certificates are then issued in
 * chunks by issueBatchChunkTx. Returns how many certificates wait to be issued.
 */
export function approveBatchTx(db: Database, ctx: ActorContext, org: Organization, jobId: string, comment?: string | null) {
  const user = decider(db, ctx, org);
  const job = batchJob(db, org, jobId);
  if (job.approval.decision === "rejected") throw new ServiceError("This batch was rejected.");
  const pending = batchPending(db, job);
  if (!pending.length) throw new ServiceError("Nothing in this batch waits for approval.");
  if (job.approval.requestedBy === user.id) throw new ServiceError("You asked for this approval, so someone else has to approve it.");
  const isFutureScheduled = Boolean(job.scheduledFor && job.scheduledFor > new Date().toISOString());
  const block = isFutureScheduled ? null : issuanceBlockReason(db, org, pending.length);
  if (block) throw new ServiceError(block);
  const resumed = job.approval.decision === "approved";
  if (!resumed) {
    job.approval.decision = "approved";
    job.approval.decidedBy = user.id;
    job.approval.decidedAt = new Date().toISOString();
    job.approval.comment = cleanComment(comment);
    if (isFutureScheduled) {
      job.status = "scheduled";
      for (const cert of pending) {
        cert.status = "scheduled";
        cert.approval = { ...job.approval, batchId: job.id };
        cert.updatedAt = job.approval.decidedAt;
      }
      recordAudit(db, ctx, {
        action: "certificate.approved", entityType: "job", entityId: job.id, organizationId: org.id,
        previousValue: { status: "pending_approval" }, newValue: { status: "scheduled", scheduledFor: job.scheduledFor, certificates: pending.length, comment: job.approval.comment },
        metadata: { requestedBy: requesterName(db, job.approval), requestedAt: job.approval.requestedAt },
      });
      notifyRequesterTx(db, org, job.approval, user.name, { count: pending.length, label: batchLabel(db, job), href: "/app/scheduled" });
      return { job, count: pending.length, resumed, scheduled: true };
    }
    recordAudit(db, ctx, {
      action: "certificate.approved", entityType: "job", entityId: job.id, organizationId: org.id,
      previousValue: { status: "pending_approval" }, newValue: { status: "issued", certificates: pending.length, comment: job.approval.comment },
      metadata: { requestedBy: requesterName(db, job.approval), requestedAt: job.approval.requestedAt },
    });
    notifyRequesterTx(db, org, job.approval, user.name, { count: pending.length, label: batchLabel(db, job), href: `/app/bulk/${job.id}` });
  }
  return { job, count: pending.length, resumed, scheduled: false };
}

/** Issues up to `limit` certificates of an approved batch. Stops early when the plan's monthly limit is reached. */
export function issueBatchChunkTx(db: Database, ctx: ActorContext, org: Organization, jobId: string, limit = 25) {
  const job = db.jobs.find((j) => j.id === jobId && j.organizationId === org.id);
  if (!job?.approval || job.approval.decision !== "approved") return { issued: [] as Certificate[], remaining: 0, blocked: null as string | null };
  const pending = batchPending(db, job);
  const issued: Certificate[] = [];
  let blocked: string | null = null;
  for (const cert of pending.slice(0, limit)) {
    blocked = issuanceBlockReason(db, org);
    if (blocked) break;
    cert.approval = { ...job.approval, batchId: job.id };
    releaseTx(db, ctx, org, cert, job.approval.sendEmail, { notify: false });
    issued.push(cert);
  }
  const remaining = pending.length - issued.length;
  // signatories of the batch are told once, when the whole batch has been released
  if (!remaining) notifyBatchSignatoriesTx(db, org, job.id);
  return { issued, remaining, blocked };
}

export function rejectBatchTx(db: Database, ctx: ActorContext, org: Organization, jobId: string, comment: string) {
  const user = decider(db, ctx, org);
  const text = cleanComment(comment);
  if (!text || text.length < 3) throw new ServiceError("Say why it is rejected (at least 3 characters).");
  const job = batchJob(db, org, jobId);
  if (job.approval.decision) throw new ServiceError(job.approval.decision === "approved" ? "This batch was already approved." : "This batch was rejected.");
  const pending = batchPending(db, job);
  const now = new Date().toISOString();
  job.approval.decision = "rejected";
  job.approval.decidedBy = user.id;
  job.approval.decidedAt = now;
  job.approval.comment = text;
  job.scheduledFor = null;
  for (const cert of pending) {
    cert.status = "draft";
    cert.scheduledFor = null;
    cert.approval = { ...job.approval, batchId: job.id };
    cert.updatedAt = now;
  }
  recordAudit(db, ctx, {
    action: "certificate.rejected", entityType: "job", entityId: job.id, organizationId: org.id,
    previousValue: { status: "pending_approval" }, newValue: { status: "draft", certificates: pending.length, comment: text },
    metadata: { requestedBy: requesterName(db, job.approval), requestedAt: job.approval.requestedAt },
  });
  notifyRequesterTx(db, org, job.approval, user.name, { count: pending.length, label: batchLabel(db, job), href: `/app/bulk/${job.id}` });
  return { job, count: pending.length };
}

function orgOf(db: Database, orgId: string) {
  const org = db.organizations.find((o) => o.id === orgId);
  if (!org) throw new ServiceError("Organization not found");
  return org;
}

export async function approveCertificate(ctx: ActorContext, orgId: string, certId: string, comment?: string | null) {
  const { cert, replaced, scheduled } = await mutate((db) => approveCertificateTx(db, ctx, orgOf(db, orgId), certId, comment));
  dispatchWebhook(orgId, "certificate.approved", { ...publicCertificatePayload(cert), comment: cert.approval?.comment ?? null });
  if (!scheduled && cert.status === "issued") dispatchIssued(orgId, cert, replaced);
  return cert;
}

export async function rejectCertificate(ctx: ActorContext, orgId: string, certId: string, comment: string) {
  const cert = await mutate((db) => rejectCertificateTx(db, ctx, orgOf(db, orgId), certId, comment));
  dispatchWebhook(orgId, "certificate.rejected", { ...publicCertificatePayload(cert), comment: cert.approval?.comment ?? null });
  return cert;
}

/** Approves a batch and issues its certificates in the background, in chunks (like the bulk job itself). */
export async function approveBatch(ctx: ActorContext, orgId: string, jobId: string, comment?: string | null) {
  const { count, resumed, approvedComment, scheduled } = await mutate((db) => {
    const r = approveBatchTx(db, ctx, orgOf(db, orgId), jobId, comment);
    return { count: r.count, resumed: r.resumed, approvedComment: r.job.approval.comment, scheduled: r.scheduled };
  });
  if (!resumed) dispatchWebhook(orgId, "certificate.approved", { batchId: jobId, certificates: count, comment: approvedComment });
  if (scheduled) return count;
  const step = async () => {
    const { issued, remaining, blocked } = await mutate((db) => issueBatchChunkTx(db, ctx, orgOf(db, orgId), jobId));
    for (const cert of issued) if (cert.status === "issued") dispatchWebhook(orgId, "certificate.issued", publicCertificatePayload(cert));
    if (blocked) console.warn(`[approvals] batch ${jobId} stopped: ${blocked}`);
    else if (issued.length && remaining > 0) setTimeout(() => void step().catch((e: Error) => console.error("[approvals]", e.message)), 100);
  };
  setTimeout(() => void step().catch((e: Error) => console.error("[approvals]", e.message)), 0);
  return count;
}

export async function rejectBatch(ctx: ActorContext, orgId: string, jobId: string, comment: string) {
  const { count, text } = await mutate((db) => {
    const r = rejectBatchTx(db, ctx, orgOf(db, orgId), jobId, comment);
    return { count: r.count, text: r.job.approval.comment };
  });
  dispatchWebhook(orgId, "certificate.rejected", { batchId: jobId, certificates: count, comment: text });
  return count;
}
