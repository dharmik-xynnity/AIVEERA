import { z } from "zod";
import type { Certificate, Database, Organization, Recipient } from "@/lib/types";
import { generateCertificateNumber, newId } from "@/lib/crypto";
import { mutate } from "@/lib/db/store";
import { computeFingerprint, signFingerprint } from "@/lib/certificate/integrity";
import { effectiveStatus, isIssued } from "@/lib/certificate/status";
import { appUrl } from "@/lib/utils";
import { recordAudit, type ActorContext } from "./audit";
import { certificateDraftSnapshot } from "@/lib/audit-snapshots";
import { queueEmail } from "./mail";
import { hasFeature, issuanceBlockReason } from "./plans";
import { dispatchWebhook } from "./webhooks";
import { issueCredentialIfEnabled } from "@/lib/credentials/service";
import { needsApproval, requestCertificateApprovalTx } from "./approvals";
import { releaseTx } from "./signatures";

const optional = z
  .string()
  .trim()
  .max(300)
  .optional()
  .nullable()
  .transform((v) => (v ? v : null));
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD");

export const certificateInputSchema = z
  .object({
    templateId: z.string().min(1, "Select a template"),
    recipientName: z.string().trim().min(2, "Recipient name is required").max(120),
    recipientEmail: z
      .string()
      .trim()
      .max(200)
      .optional()
      .nullable()
      .transform((v) => (v ? v.toLowerCase() : null))
      .refine((v) => !v || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v), "Invalid email address"),
    recipientExternalId: optional,
    title: z.string().trim().min(2, "Certificate title is required").max(160),
    description: z.string().trim().min(2, "Description is required").max(1000),
    type: z.string().min(1, "Certificate type is required"),
    courseName: optional,
    courseDuration: optional,
    grade: optional,
    credentialLevel: optional,
    issuerName: z.string().trim().min(2, "Issuer name is required").max(120),
    issuerDesignation: z.string().trim().max(120).default(""),
    issuedAt: date,
    expiresAt: date.optional().nullable().or(z.literal("")).transform((v) => (v ? v : null)),
    metadata: z.record(z.string(), z.string().max(300)).default({}),
  })
  .refine((v) => !v.expiresAt || v.expiresAt > v.issuedAt, { message: "Expiration must be after the issue date", path: ["expiresAt"] });

export type CertificateInput = z.infer<typeof certificateInputSchema>;

export class ServiceError extends Error {}

function isTaken(db: Database) {
  const nums = new Set([...db.certificates.map((c) => c.certificateNumber), ...db.retiredNumbers]);
  return (n: string) => nums.has(n);
}

export function upsertRecipient(
  db: Database,
  orgId: string,
  r: { name: string; email: string | null; externalId: string | null; program?: string | null },
): Recipient {
  const now = new Date().toISOString();
  let rec =
    (r.email && db.recipients.find((x) => x.organizationId === orgId && x.email === r.email)) ||
    (r.externalId && db.recipients.find((x) => x.organizationId === orgId && x.externalId === r.externalId)) ||
    null;
  if (!rec) {
    rec = {
      id: newId("rcp"), organizationId: orgId, name: r.name, email: r.email, phone: null, externalId: r.externalId,
      department: null, program: r.program ?? null, createdAt: now, updatedAt: now,
    };
    db.recipients.push(rec);
  } else {
    rec.name = r.name;
    if (r.externalId && !rec.externalId) rec.externalId = r.externalId;
    rec.updatedAt = now;
  }
  return rec;
}

function sealCertificate(cert: Certificate, actorId: string | null) {
  const ts = new Date().toISOString();
  cert.status = "issued";
  cert.issuedBy = actorId;
  cert.issuedTimestamp = ts;
  cert.certificateHash = computeFingerprint(cert);
  cert.signature = signFingerprint(cert.certificateHash);
  cert.updatedAt = ts;
}

/**
 * Seals a draft or approved certificate and does everything that goes with issuing it: the Open Badges credential,
 * the audit entry, the recipient's email and, for a replacement, marking the original as replaced.
 * Returns the original certificate when one was replaced (for the certificate.replaced webhook).
 */
export function issueSealedTx(db: Database, ctx: ActorContext, org: Organization, cert: Certificate, sendEmail: boolean): Certificate | null {
  const previous = cert.status;
  sealCertificate(cert, ctx.user?.id ?? null);
  issueCredentialIfEnabled(db, cert, org);
  recordAudit(db, ctx, {
    action: "certificate.issued", entityType: "certificate", entityId: cert.id, certificateNumber: cert.certificateNumber,
    organizationId: org.id, previousValue: { status: previous }, newValue: { status: "issued", fingerprint: cert.certificateHash },
  });
  if (sendEmail && sendIssuedEmail(db, cert, org)) {
    recordAudit(db, ctx, { action: "certificate.email_sent", entityType: "certificate", entityId: cert.id, certificateNumber: cert.certificateNumber, organizationId: org.id, metadata: { to: cert.recipientEmail } });
  }
  if (!cert.replacesId) return null;
  const original = db.certificates.find((c) => c.id === cert.replacesId && c.organizationId === org.id);
  if (!original || original.status === "replaced" || !isIssued(original)) return null;
  const prev = effectiveStatus(original);
  original.status = "replaced";
  original.replacedById = cert.id;
  original.updatedAt = new Date().toISOString();
  recordAudit(db, ctx, {
    action: "certificate.replaced", entityType: "certificate", entityId: original.id, certificateNumber: original.certificateNumber,
    organizationId: org.id, previousValue: { status: prev }, newValue: { status: "replaced", replacedBy: cert.certificateNumber },
  });
  return original;
}

/** Webhook for a certificate that was just issued (after the change is saved); a replacement sends certificate.replaced. */
export function dispatchIssued(orgId: string, cert: Certificate, original: Certificate | null) {
  if (original) dispatchWebhook(orgId, "certificate.replaced", { original: original.certificateNumber, replacement: publicCertificatePayload(cert) });
  else dispatchWebhook(orgId, "certificate.issued", publicCertificatePayload(cert));
}

export function sendIssuedEmail(db: Database, cert: Certificate, org: Organization) {
  if (!cert.recipientEmail) return false;
  if (!hasFeature(db, org, "email_delivery")) return false;
  const base = appUrl();
  queueEmail(db, "certificate_issued", cert.recipientEmail, {
    recipient: cert.recipientName, organization: org.name, title: cert.title, certificateId: cert.certificateNumber,
    viewLink: `${base}/c/${cert.certificateNumber}`, verifyLink: `${cert.verificationUrl}?s=link`,
    downloadLink: `${base}/api/certificates/${cert.certificateNumber}/pdf`,
  }, org);
  cert.emailSentAt = new Date().toISOString();
  return true;
}

/**
 * Create (and optionally issue) a certificate inside an existing transaction. When the organization requires approval
 * (AV-75), "issue" puts the certificate in pending_approval instead; a bulk batch's certificates wait for the batch.
 * A design with signature slots (AV-77) is sent for signing; a batch's signatories are told once the batch is ready.
 */
export function createCertificateTx(
  db: Database,
  ctx: ActorContext,
  org: Organization,
  input: CertificateInput,
  opts: { issue: boolean; sendEmail: boolean; batchId?: string | null; replacesId?: string | null },
) {
  const tpl = db.templates.find((t) => t.id === input.templateId && t.organizationId === org.id);
  if (!tpl) throw new ServiceError("Template not found");
  if (opts.issue) {
    const block = issuanceBlockReason(db, org);
    if (block) throw new ServiceError(block);
  }
  const recipient = upsertRecipient(db, org.id, {
    name: input.recipientName, email: input.recipientEmail, externalId: input.recipientExternalId, program: input.courseName,
  });
  const year = Number(input.issuedAt.slice(0, 4)) || new Date().getFullYear();
  const number = generateCertificateNumber(isTaken(db), year);
  const now = new Date().toISOString();
  const cert: Certificate = {
    id: newId("crt"),
    certificateNumber: number,
    organizationId: org.id,
    templateId: tpl.id,
    recipientId: recipient.id,
    recipientName: input.recipientName,
    recipientEmail: input.recipientEmail,
    recipientExternalId: input.recipientExternalId,
    title: input.title,
    description: input.description,
    type: input.type,
    courseName: input.courseName,
    courseDuration: input.courseDuration,
    grade: input.grade,
    credentialLevel: input.credentialLevel,
    metadata: input.metadata ?? {},
    issuerName: input.issuerName,
    issuerDesignation: input.issuerDesignation ?? "",
    issuedAt: input.issuedAt,
    expiresAt: input.expiresAt,
    status: "draft",
    design: structuredClone(tpl.design),
    certificateHash: null,
    signature: null,
    verificationUrl: `${appUrl()}/verify/${number}`,
    replacedById: null,
    replacesId: opts.replacesId ?? null,
    revokedAt: null,
    revocationReason: null,
    revocationPublic: true,
    suspendedReason: null,
    verificationCount: 0,
    lastVerifiedAt: null,
    emailSentAt: null,
    remindersSent: [],
    batchId: opts.batchId ?? null,
    createdBy: ctx.user?.id ?? "api",
    issuedBy: null,
    issuedTimestamp: null,
    createdAt: now,
    updatedAt: now,
  };
  db.certificates.push(cert);
  recordAudit(db, ctx, {
    action: "certificate.created", entityType: "certificate", entityId: cert.id, certificateNumber: number,
    organizationId: org.id, newValue: { ...certificateDraftSnapshot(cert), templateId: tpl.name, status: "draft" },
  });
  if (opts.issue) {
    if (needsApproval(org, { bulk: Boolean(opts.batchId), templateId: tpl.id })) {
      requestCertificateApprovalTx(db, ctx, org, cert, { sendEmail: opts.sendEmail, batchId: opts.batchId ?? null });
    } else {
      releaseTx(db, ctx, org, cert, opts.sendEmail, { notify: !opts.batchId });
    }
  }
  return cert;
}

/** The certificate that `cert` replaced when it was issued, if any. */
export function replacedOriginal(db: Database, cert: Certificate) {
  return cert.replacesId ? db.certificates.find((c) => c.id === cert.replacesId && c.replacedById === cert.id) ?? null : null;
}

export async function createCertificate(ctx: ActorContext, orgId: string, input: CertificateInput, opts: { issue: boolean; sendEmail: boolean }) {
  const { cert, replaced } = await mutate((db) => {
    const org = db.organizations.find((o) => o.id === orgId);
    if (!org) throw new ServiceError("Organization not found");
    const cert = createCertificateTx(db, ctx, org, input, opts);
    return { cert, replaced: replacedOriginal(db, cert) };
  });
  if (cert.status === "issued") dispatchIssued(orgId, cert, replaced);
  if (cert.status === "pending_approval") dispatchApprovalRequested(orgId, cert);
  return cert;
}

export async function updateDraft(ctx: ActorContext, orgId: string, certId: string, input: CertificateInput) {
  return await mutate((db) => {
    const cert = db.certificates.find((c) => c.id === certId && c.organizationId === orgId);
    if (!cert) throw new ServiceError("Certificate not found");
    if (cert.status !== "draft") throw new ServiceError("Issued certificates are immutable. Issue a replacement instead.");
    if (cert.approval?.decision === "approved") throw new ServiceError("Approved certificates cannot be edited.");
    const tpl = db.templates.find((t) => t.id === input.templateId && t.organizationId === orgId);
    if (!tpl) throw new ServiceError("Template not found");
    const before = certificateDraftSnapshot(cert);
    const recipient = upsertRecipient(db, orgId, { name: input.recipientName, email: input.recipientEmail, externalId: input.recipientExternalId, program: input.courseName });
    Object.assign(cert, {
      ...input,
      issuerDesignation: input.issuerDesignation ?? "",
      recipientId: recipient.id,
      templateId: tpl.id,
      design: structuredClone(tpl.design),
      updatedAt: new Date().toISOString(),
    });
    recordAudit(db, ctx, {
      action: "certificate.updated", entityType: "certificate", entityId: cert.id, certificateNumber: cert.certificateNumber,
      organizationId: orgId, previousValue: before, newValue: certificateDraftSnapshot(cert),
    });
    return cert;
  });
}

/** Issues a draft, or asks for approval when the organization requires it (AV-75), or for signatures (AV-77). */
export async function issueDraft(ctx: ActorContext, orgId: string, certId: string, sendEmail: boolean) {
  const { cert, replaced } = await mutate((db) => {
    const org = db.organizations.find((o) => o.id === orgId)!;
    const cert = db.certificates.find((c) => c.id === certId && c.organizationId === orgId);
    if (!cert) throw new ServiceError("Certificate not found");
    if (cert.status !== "draft") throw new ServiceError("Only drafts can be issued");
    const block = issuanceBlockReason(db, org);
    if (block) throw new ServiceError(block);
    if (cert.replacesId) assertReplaceable(db, orgId, cert.replacesId, cert.id);
    const tpl = db.templates.find((t) => t.id === cert.templateId);
    if (tpl) cert.design = structuredClone(tpl.design);
    // a draft that came from a bulk batch counts as bulk, so a rejected batch cannot be issued row by row without approval
    if (needsApproval(org, { bulk: Boolean(cert.batchId), templateId: cert.templateId })) {
      requestCertificateApprovalTx(db, ctx, org, cert, { sendEmail });
      return { cert, replaced: null };
    }
    const replaced = releaseTx(db, ctx, org, cert, sendEmail);
    return { cert, replaced };
  });
  if (cert.status === "pending_approval") dispatchApprovalRequested(orgId, cert);
  else if (cert.status === "issued") dispatchIssued(orgId, cert, replaced);
  return cert;
}

/** A certificate can be replaced once, and only while no other replacement waits for approval or signatures. */
function assertReplaceable(db: Database, orgId: string, originalId: string, exceptId: string | null) {
  const original = db.certificates.find((c) => c.id === originalId && c.organizationId === orgId);
  if (!original) throw new ServiceError("Original certificate not found");
  if (!isIssued(original)) throw new ServiceError("Drafts can be edited directly");
  if (original.status === "replaced") throw new ServiceError("This certificate has already been replaced");
  if (db.certificates.some((c) => c.replacesId === original.id && c.id !== exceptId && c.status === "pending_approval"))
    throw new ServiceError("A replacement for this certificate is already waiting for approval");
  if (db.certificates.some((c) => c.replacesId === original.id && c.id !== exceptId && c.status === "pending_signatures"))
    throw new ServiceError("A replacement for this certificate is already waiting for signatures");
  return original;
}

export function dispatchApprovalRequested(orgId: string, cert: Certificate) {
  dispatchWebhook(orgId, "certificate.approval_requested", {
    ...publicCertificatePayload(cert), requestedAt: cert.approval?.requestedAt ?? null, replaces: cert.replacesId ? true : undefined,
  });
}

export async function deleteDraft(ctx: ActorContext, orgId: string, certId: string) {
  await mutate((db) => {
    const idx = db.certificates.findIndex((c) => c.id === certId && c.organizationId === orgId);
    if (idx < 0) throw new ServiceError("Certificate not found");
    const cert = db.certificates[idx];
    if (cert.status !== "draft") throw new ServiceError("Issued certificates can never be deleted (SRS §30).");
    db.certificates.splice(idx, 1);
    db.retiredNumbers.push(cert.certificateNumber); // IDs are never reused
    recordAudit(db, ctx, { action: "certificate.draft_deleted", entityType: "certificate", entityId: cert.id, certificateNumber: cert.certificateNumber, organizationId: orgId, previousValue: { title: cert.title, recipient: cert.recipientName } });
  });
}

export async function revokeCertificate(
  ctx: ActorContext,
  orgId: string | null,
  certId: string,
  reason: string,
  publicReason: boolean,
  notify: boolean,
) {
  const cert = await mutate((db) => {
    const cert = db.certificates.find((c) => c.id === certId && (!orgId || c.organizationId === orgId));
    if (!cert) throw new ServiceError("Certificate not found");
    if (cert.status === "draft") throw new ServiceError("Drafts cannot be revoked — delete the draft instead.");
    if (cert.status === "pending_approval") throw new ServiceError("This certificate is waiting for approval and has not been issued.");
    if (cert.status === "pending_signatures") throw new ServiceError("This certificate is waiting for signatures and has not been issued.");
    if (cert.status === "revoked") throw new ServiceError("Certificate is already revoked");
    const prev = effectiveStatus(cert);
    const now = new Date().toISOString();
    cert.status = "revoked";
    cert.revokedAt = now;
    cert.revocationReason = reason;
    cert.revocationPublic = publicReason;
    cert.updatedAt = now;
    cert.revokedBy = ctx.user?.id ?? "api";
    recordAudit(db, ctx, {
      action: "certificate.revoked", entityType: "certificate", entityId: cert.id, certificateNumber: cert.certificateNumber,
      organizationId: cert.organizationId, previousValue: { status: prev }, newValue: { status: "revoked", reason, publicReason },
    });
    const org = db.organizations.find((o) => o.id === cert.organizationId)!;
    if (notify && cert.recipientEmail && hasFeature(db, org, "email_delivery")) {
      queueEmail(db, "certificate_revoked", cert.recipientEmail, {
        recipient: cert.recipientName, organization: org.name, title: cert.title, certificateId: cert.certificateNumber, reason,
      }, org);
    }
    return cert;
  });
  dispatchWebhook(cert.organizationId, "certificate.revoked", { ...publicCertificatePayload(cert), reason: publicReason ? reason : null });
  return cert;
}

/**
 * Issues a replacement. With approval required (AV-75) the replacement waits for approval and the original stays as it
 * is until the replacement is approved.
 */
export async function replaceCertificate(ctx: ActorContext, orgId: string, originalId: string, input: CertificateInput, sendEmail: boolean) {
  const { replaced, replacement } = await mutate((db) => {
    const org = db.organizations.find((o) => o.id === orgId)!;
    const original = assertReplaceable(db, orgId, originalId, null);
    const replacement = createCertificateTx(db, ctx, org, input, { issue: true, sendEmail, replacesId: original.id });
    return { replaced: replacedOriginal(db, replacement), replacement };
  });
  if (replacement.status === "pending_approval") dispatchApprovalRequested(orgId, replacement);
  else if (replacement.status === "issued") dispatchIssued(orgId, replacement, replaced);
  return replacement;
}

export async function resendCertificate(ctx: ActorContext, orgId: string, certId: string) {
  return await mutate((db) => {
    const org = db.organizations.find((o) => o.id === orgId)!;
    const cert = db.certificates.find((c) => c.id === certId && c.organizationId === orgId);
    if (!cert) throw new ServiceError("Certificate not found");
    if (!isIssued(cert)) throw new ServiceError("Issue the certificate before sending it");
    if (!cert.recipientEmail) throw new ServiceError("This recipient has no email address");
    if (!hasFeature(db, org, "email_delivery")) throw new ServiceError("Email delivery requires the Professional plan or higher");
    sendIssuedEmail(db, cert, org);
    recordAudit(db, ctx, { action: "certificate.email_sent", entityType: "certificate", entityId: cert.id, certificateNumber: cert.certificateNumber, organizationId: orgId, metadata: { to: cert.recipientEmail, resend: true } });
    return cert;
  });
}

export async function setSuspension(ctx: ActorContext, certId: string, suspend: boolean, reason: string) {
  return await mutate((db) => {
    const cert = db.certificates.find((c) => c.id === certId);
    if (!cert) throw new ServiceError("Certificate not found");
    if (suspend) {
      if (cert.status !== "issued") throw new ServiceError("Only active certificates can be suspended");
      cert.status = "suspended";
      cert.suspendedReason = reason;
    } else {
      if (cert.status !== "suspended") throw new ServiceError("Certificate is not suspended");
      cert.status = "issued";
      cert.suspendedReason = null;
    }
    cert.updatedAt = new Date().toISOString();
    recordAudit(db, ctx, {
      action: suspend ? "certificate.suspended" : "certificate.reinstated", entityType: "certificate", entityId: cert.id,
      certificateNumber: cert.certificateNumber, organizationId: cert.organizationId, newValue: { status: cert.status, reason },
    });
    return cert;
  });
}

export function publicCertificatePayload(c: Certificate) {
  return {
    certificateId: c.certificateNumber,
    status: effectiveStatus(c),
    recipient: c.recipientName,
    certificateName: c.title,
    issuedAt: c.issuedAt,
    expiresAt: c.expiresAt,
    verificationUrl: c.verificationUrl,
    fingerprint: c.certificateHash,
  };
}
