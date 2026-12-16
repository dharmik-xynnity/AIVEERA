import type { CanvasDesign, Certificate, CertificateSignature, Database, Organization, Signatory, TemplateDesign } from "@/lib/types";
import { newId, randomToken, sha256 } from "@/lib/crypto";
import { mutate } from "@/lib/db/store";
import { appUrl } from "@/lib/utils";
import { recordAudit, type ActorContext } from "./audit";
import { queueEmail } from "./mail";
import { notifyUsersTx } from "./notifications";
import { dispatchIssued, issueSealedTx, ServiceError } from "./certificates";
import { issuanceBlockReason } from "./plans";

/**
 * Multiple signatories with e-signature capture (AV-77).
 *
 * Templates made in the Studio can hold signature slots, each bound to one of the organization's signatories. When such
 * a certificate is issued (after any approval, AV-75) it is not sealed: it waits in pending_signatures and every
 * signatory is asked to sign, in the app when they are a team member and through an emailed link otherwise. When the
 * last one signs, the certificate is sealed (the signatures are part of its fingerprint), issued and emailed.
 */

/** Signing links in emails stay valid this long. */
export const SIGN_LINK_DAYS = 30;
/** Links kept per signatory (older ones stop working). */
const SIGN_LINKS_KEPT = 20;
/** Reminders: the first one this long after the request, then again after the same time, at most REMINDERS_MAX times. */
export const REMINDER_AFTER_MS = 2 * 864e5;
export const REMINDERS_MAX = 3;
/** Largest signature image accepted (data URL length). */
export const SIGNATURE_MAX_LENGTH = 400_000;
const SIGNATURE_IMAGE = /^data:image\/(png|jpe?g);base64,[A-Za-z0-9+/=]+$/;

// ------------------------------------------------------------------------------------------------ design slots

/** Signature slots of a design, by signatory (a signatory may sign in more than one slot). Unbound slots have key "". */
export function signatureSlots(design: Pick<TemplateDesign, "canvas"> | null | undefined) {
  const slots = new Map<string, string[]>();
  for (const el of design?.canvas?.elements ?? []) {
    if (el.type !== "signature" || el.hidden) continue;
    const key = el.signatoryId ?? "";
    slots.set(key, [...(slots.get(key) ?? []), el.id]);
  }
  return slots;
}

/**
 * Who each slot of a design names before anyone has signed: previews of drafts and of the issue form show the
 * signatory's name and designation under an empty signature line.
 */
export function slotHints(db: Database, orgId: string, design: Pick<TemplateDesign, "canvas"> | null | undefined) {
  const out: Record<string, { name: string; designation: string; image: null }> = {};
  for (const el of design?.canvas?.elements ?? []) {
    if (el.type !== "signature" || el.hidden || !el.signatoryId) continue;
    const who = db.signatories.find((s) => s.id === el.signatoryId && s.organizationId === orgId);
    if (who) out[el.id] = { name: who.name, designation: who.designation, image: null };
  }
  return out;
}

export function hasSignatureSlots(design: Pick<TemplateDesign, "canvas"> | null | undefined) {
  return signatureSlots(design).size > 0;
}

/** Problems with the signature slots of a design about to be saved for an organization. */
export function slotProblems(db: Database, orgId: string, canvas: CanvasDesign | null | undefined): string | null {
  for (const el of canvas?.elements ?? []) {
    if (el.type !== "signature" || !el.signatoryId) continue;
    if (!db.signatories.some((s) => s.id === el.signatoryId && s.organizationId === orgId)) return "A signature slot uses a signatory that does not exist. Choose another one.";
  }
  return null;
}

// ------------------------------------------------------------------------------------------------ signatories

export function validSignatureImage(image: string | null | undefined): string | null {
  if (!image) return null;
  if (!SIGNATURE_IMAGE.test(image)) throw new ServiceError("The signature must be a PNG or JPEG image.");
  if (image.length > SIGNATURE_MAX_LENGTH) throw new ServiceError("The signature image is too large (max 300 KB).");
  return image;
}

export function orgSignatories(db: Database, orgId: string) {
  return db.signatories.filter((s) => s.organizationId === orgId).sort((a, b) => a.name.localeCompare(b.name));
}

/** The signatory records of a team member in an organization. */
export function signatoriesOfUser(db: Database, userId: string, orgId: string) {
  return db.signatories.filter((s) => s.userId === userId && s.organizationId === orgId && s.active);
}

/** The person signing requests reach: a linked active team member, or the signatory's email. */
function contactOf(db: Database, signatory: Signatory) {
  const user = signatory.userId ? db.users.find((u) => u.id === signatory.userId && u.status === "active") : null;
  const member = user && db.memberships.some((m) => m.userId === user.id && m.organizationId === signatory.organizationId && m.status === "active");
  if (user && member) return { user, email: user.email, name: user.name };
  return signatory.email ? { user: null, email: signatory.email, name: signatory.name } : null;
}

export interface SignatoryInput {
  id?: string | null;
  name: string;
  designation: string;
  email: string | null;
  userId: string | null;
  signatureImage: string | null;
  /** keep the saved image when no new one is given */
  keepImage?: boolean;
  active: boolean;
}

export function saveSignatoryTx(db: Database, ctx: ActorContext, orgId: string, input: SignatoryInput) {
  const name = input.name.trim().slice(0, 120);
  const designation = input.designation.trim().slice(0, 120);
  const email = input.email?.trim().toLowerCase() || null;
  if (name.length < 2) throw new ServiceError("Name is required.");
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new ServiceError("Invalid email address.");
  const userId = input.userId || null;
  if (userId && !db.memberships.some((m) => m.userId === userId && m.organizationId === orgId && m.status === "active")) {
    throw new ServiceError("Choose a member of your team.");
  }
  if (!userId && !email) throw new ServiceError("Give an email address or link the signatory to a team member, so they can be asked to sign.");
  if (userId && db.signatories.some((s) => s.organizationId === orgId && s.userId === userId && s.id !== input.id)) {
    throw new ServiceError("This team member is already a signatory.");
  }
  const image = validSignatureImage(input.signatureImage);
  const now = new Date().toISOString();
  let signatory = input.id ? db.signatories.find((s) => s.id === input.id && s.organizationId === orgId) : undefined;
  if (input.id && !signatory) throw new ServiceError("Signatory not found");
  const before = signatory ? { name: signatory.name, designation: signatory.designation, email: signatory.email, userId: signatory.userId, active: signatory.active } : null;
  if (!signatory) {
    signatory = {
      id: newId("sgn"), organizationId: orgId, name, designation, email, userId, signatureImage: image, active: input.active,
      signLinks: [], createdBy: ctx.user?.id ?? null, createdAt: now, updatedAt: now,
    };
    db.signatories.push(signatory);
  } else {
    // a new contact must not be able to use links sent to the old one
    if (signatory.email !== email || signatory.userId !== userId) signatory.signLinks = [];
    Object.assign(signatory, { name, designation, email, userId, active: input.active, updatedAt: now });
    if (image || !input.keepImage) signatory.signatureImage = image;
  }
  recordAudit(db, ctx, {
    action: before ? "signatory.updated" : "signatory.created", entityType: "signatory", entityId: signatory.id, organizationId: orgId,
    previousValue: before, newValue: { name, designation, email, userId, active: input.active, signatureImage: Boolean(signatory.signatureImage) },
  });
  return signatory;
}

/** Removes a signatory. Refused while a template or a waiting certificate still uses them. */
export function deleteSignatoryTx(db: Database, ctx: ActorContext, orgId: string, id: string) {
  const index = db.signatories.findIndex((s) => s.id === id && s.organizationId === orgId);
  if (index < 0) throw new ServiceError("Signatory not found");
  const signatory = db.signatories[index];
  const template = db.templates.find((t) => t.organizationId === orgId && t.status === "active" && signatureSlots(t.design).has(id));
  if (template) throw new ServiceError(`The template "${template.name}" has a signature slot for this signatory. Choose someone else there first.`);
  const waiting = pendingFor(db, signatory).length;
  if (waiting) throw new ServiceError(`${waiting} certificate(s) wait for this signatory. Replace them on the Signatures page first.`);
  db.signatories.splice(index, 1);
  recordAudit(db, ctx, { action: "signatory.deleted", entityType: "signatory", entityId: id, organizationId: orgId, previousValue: { name: signatory.name, designation: signatory.designation } });
}

// ------------------------------------------------------------------------------------------------ requests

const now = () => new Date().toISOString();

/** Certificates of the organization that wait for signatures. */
export function waitingCertificates(db: Database, orgId: string) {
  return db.certificates.filter((c) => c.organizationId === orgId && c.status === "pending_signatures" && c.signatures?.length);
}

/** Certificates waiting for this signatory's signature. */
export function pendingFor(db: Database, signatory: Pick<Signatory, "id" | "organizationId">) {
  return waitingCertificates(db, signatory.organizationId).filter((c) => c.signatures!.some((s) => s.signatoryId === signatory.id && s.status === "pending"));
}

/** Number of certificates waiting for the user's own signature in this organization (navigation badge). */
export function pendingSignatureCount(db: Database, userId: string, orgId: string) {
  const ids = new Set(signatoriesOfUser(db, userId, orgId).map((s) => s.id));
  if (!ids.size) return 0;
  return waitingCertificates(db, orgId).filter((c) => c.signatures!.some((s) => ids.has(s.signatoryId) && s.status === "pending")).length;
}

/** Builds the signature entries of a certificate from its design. Throws when a slot has no usable signatory. */
function entriesFor(db: Database, org: Organization, cert: Certificate): CertificateSignature[] {
  const slots = signatureSlots(cert.design);
  if (slots.has("")) throw new ServiceError("A signature slot of this template has no signatory. Choose one in the template first.");
  const at = now();
  return [...slots.entries()].map(([signatoryId, slotIds]) => {
    const signatory = db.signatories.find((s) => s.id === signatoryId && s.organizationId === org.id);
    if (!signatory) throw new ServiceError("A signatory of this template no longer exists. Choose another one in the template.");
    if (!signatory.active) throw new ServiceError(`${signatory.name} is not an active signatory. Activate them or choose someone else in the template.`);
    if (!contactOf(db, signatory)) throw new ServiceError(`${signatory.name} cannot be reached: give them an email address or link them to a team member.`);
    return {
      id: newId("sig"), slotIds, signatoryId, name: signatory.name, designation: signatory.designation, status: "pending", requestedAt: at,
      notifiedAt: null, remindersSent: 0, lastReminderAt: null, signedAt: null, signedBy: null, image: null,
    };
  });
}

/**
 * Issues a draft or approved certificate, or, when its design has signature slots, sends it for signing instead.
 * `notify: false` leaves telling the signatories to the caller (bulk batches tell each signatory once per batch).
 * Returns the original certificate when an issued replacement replaced it.
 */
export function releaseTx(db: Database, ctx: ActorContext, org: Organization, cert: Certificate, sendEmail: boolean, opts: { notify?: boolean } = {}) {
  if (!hasSignatureSlots(cert.design)) return issueSealedTx(db, ctx, org, cert, sendEmail);
  const previous = cert.status;
  cert.signatures = entriesFor(db, org, cert);
  cert.signing = { requestedBy: ctx.user?.id ?? "api", requestedAt: now(), sendEmail };
  cert.status = "pending_signatures";
  cert.updatedAt = cert.signing.requestedAt;
  recordAudit(db, ctx, {
    action: "certificate.signature_requested", entityType: "certificate", entityId: cert.id, certificateNumber: cert.certificateNumber, organizationId: org.id,
    previousValue: { status: previous }, newValue: { status: "pending_signatures", signatories: cert.signatures.map((s) => `${s.name} (${s.designation})`) },
  });
  if (opts.notify !== false) notifySignatoriesTx(db, org, [cert]);
  return null;
}

function itemLabel(db: Database, certs: Certificate[]) {
  const batches = new Set(certs.map((c) => c.batchId));
  if (certs.length > 1 && batches.size === 1 && certs[0].batchId) {
    const job = db.jobs.find((j) => j.id === certs[0].batchId);
    const template = job && db.templates.find((t) => t.id === job.templateId)?.name;
    return template ? `${template} · ${certs[0].batchId}` : String(certs[0].batchId);
  }
  const first = `${certs[0].certificateNumber} (${certs[0].recipientName})`;
  return certs.length > 1 ? `${first} +${certs.length - 1}` : first;
}

/** A new signing link for a signatory without an account. Only its hash is stored. */
function newSignLink(signatory: Signatory) {
  const token = randomToken(32);
  const at = Date.now();
  signatory.signLinks = [
    ...(signatory.signLinks ?? []).filter((l) => Date.parse(l.expiresAt) > at),
    { hash: sha256(token), expiresAt: new Date(at + SIGN_LINK_DAYS * 864e5).toISOString() },
  ].slice(-SIGN_LINKS_KEPT);
  return `${appUrl()}/sign/${token}`;
}

/** Email (and in-app message for team members) to one signatory about some of their waiting certificates. */
function tellSignatoryTx(db: Database, org: Organization, signatory: Signatory, certs: Certificate[], kind: "requested" | "reminder") {
  const contact = contactOf(db, signatory);
  if (!contact || !certs.length) return false;
  const item = itemLabel(db, certs);
  const link = contact.user ? `${appUrl()}/app/signatures` : newSignLink(signatory);
  if (contact.user) {
    notifyUsersTx(db, [contact.user.id], {
      organizationId: org.id, kind: kind === "reminder" ? "signature.reminder" : "signature.requested",
      title: kind === "reminder" ? "Signature reminder" : "Signature requested", detail: `${certs.length} · ${item}`, href: "/app/signatures",
    });
  }
  queueEmail(db, kind === "reminder" ? "signature_reminder" : "signature_requested", contact.email, {
    name: contact.name, designation: signatory.designation || signatory.name, count: String(certs.length), item, organization: org.name, link,
  }, org);
  return true;
}

/** Tells every signatory not told yet about the given certificates: one message per signatory. Returns how many were told. */
export function notifySignatoriesTx(db: Database, org: Organization, certs: Certificate[]) {
  const bySignatory = new Map<string, Certificate[]>();
  for (const cert of certs) {
    if (cert.status !== "pending_signatures") continue;
    for (const entry of cert.signatures ?? []) {
      if (entry.status !== "pending" || entry.notifiedAt) continue;
      bySignatory.set(entry.signatoryId, [...(bySignatory.get(entry.signatoryId) ?? []), cert]);
    }
  }
  let told = 0;
  const at = now();
  for (const [signatoryId, list] of bySignatory) {
    const signatory = db.signatories.find((s) => s.id === signatoryId);
    if (!signatory || !tellSignatoryTx(db, org, signatory, list, "requested")) continue;
    told++;
    for (const cert of list) for (const e of cert.signatures!) if (e.signatoryId === signatoryId && e.status === "pending") e.notifiedAt = at;
  }
  return told;
}

/** Certificates of a bulk batch that wait for signatures: tells their signatories once the batch is ready. */
export function notifyBatchSignatoriesTx(db: Database, org: Organization, batchId: string) {
  return notifySignatoriesTx(db, org, db.certificates.filter((c) => c.batchId === batchId && c.organizationId === org.id));
}

// ------------------------------------------------------------------------------------------------ signing

export interface SignResult {
  signed: Certificate[];
  issued: { cert: Certificate; replaced: Certificate | null }[];
  blocked: string | null;
}

/**
 * Signs the given waiting certificates (or all of them when `certIds` is empty) as `signatory` with the captured image.
 * A certificate whose last signature this is gets sealed and issued, unless the plan's limit is reached: then it stays
 * signed and waiting, and is issued by the next signature or by "Issue now" once the limit allows.
 */
export function signTx(
  db: Database, ctx: ActorContext, signatory: Signatory, certIds: string[], image: string,
  opts: { via: string; save?: boolean },
): SignResult {
  const org = db.organizations.find((o) => o.id === signatory.organizationId);
  if (!org) throw new ServiceError("Organization not found");
  if (!signatory.active) throw new ServiceError("You are no longer a signatory of this organization.");
  const signature = validSignatureImage(image);
  if (!signature) throw new ServiceError("Draw or upload your signature first.");
  const wanted = new Set(certIds);
  const targets = pendingFor(db, signatory).filter((c) => !wanted.size || wanted.has(c.id));
  if (!targets.length) throw new ServiceError("Nothing waits for your signature any more.");
  const at = now();
  const result: SignResult = { signed: [], issued: [], blocked: null };
  for (const cert of targets) {
    const entry = cert.signatures!.find((s) => s.signatoryId === signatory.id && s.status === "pending")!;
    entry.status = "signed";
    entry.signedAt = at;
    entry.signedBy = opts.via;
    entry.image = signature;
    cert.updatedAt = at;
    result.signed.push(cert);
    recordAudit(db, ctx, {
      action: "certificate.signed", entityType: "certificate", entityId: cert.id, certificateNumber: cert.certificateNumber, organizationId: org.id,
      newValue: { signatory: signatory.name, designation: entry.designation, signedAt: at },
      metadata: { signatoryId: signatory.id, via: opts.via === "link" ? "email link" : "app" },
    });
    const issued = completeTx(db, ctx, org, cert);
    if (issued === "blocked") result.blocked = issuanceBlockReason(db, org);
    else if (issued) result.issued.push(issued);
  }
  if (opts.save) {
    signatory.signatureImage = signature;
    signatory.updatedAt = at;
  }
  return result;
}

/** Seals and issues a certificate once every signatory has signed. */
function completeTx(db: Database, ctx: ActorContext, org: Organization, cert: Certificate) {
  if (cert.status !== "pending_signatures" || cert.signatures?.some((s) => s.status !== "signed")) return null;
  if (issuanceBlockReason(db, org)) return "blocked" as const;
  const replaced = issueSealedTx(db, ctx, org, cert, cert.signing?.sendEmail ?? false);
  return { cert, replaced };
}

/** Issues fully signed certificates that were held back by the plan's limit. */
export function issueSignedTx(db: Database, ctx: ActorContext, org: Organization, certIds: string[]) {
  const result: SignResult = { signed: [], issued: [], blocked: null };
  for (const cert of waitingCertificates(db, org.id).filter((c) => certIds.includes(c.id))) {
    const issued = completeTx(db, ctx, org, cert);
    if (issued === "blocked") {
      result.blocked = issuanceBlockReason(db, org);
      break;
    }
    if (issued) result.issued.push(issued);
  }
  return result;
}

function dispatchSignResult(orgId: string, result: SignResult) {
  for (const { cert, replaced } of result.issued) dispatchIssued(orgId, cert, replaced);
}

/** A team member signs in the app as their own signatory record. */
export async function signAsMember(ctx: ActorContext, orgId: string, signatoryId: string, certIds: string[], image: string, save: boolean) {
  if (!ctx.user) throw new ServiceError("Sign in first.");
  const userId = ctx.user.id;
  const result = await mutate((db) => {
    const signatory = db.signatories.find((s) => s.id === signatoryId && s.organizationId === orgId && s.userId === userId);
    if (!signatory) throw new ServiceError("You are not this signatory.");
    if (!db.memberships.some((m) => m.userId === userId && m.organizationId === orgId && m.status === "active")) throw new ServiceError("You are not a member of this organization.");
    return signTx(db, ctx, signatory, certIds, image, { via: userId, save });
  });
  dispatchSignResult(orgId, result);
  return result;
}

/** The signatory an emailed link belongs to, if the link is still valid. */
export function signatoryForToken(db: Database, token: string) {
  if (!/^[A-Za-z0-9_-]{20,100}$/.test(token)) return null;
  const hash = sha256(token);
  const at = Date.now();
  return db.signatories.find((s) => s.active && !s.userId && (s.signLinks ?? []).some((l) => l.hash === hash && Date.parse(l.expiresAt) > at)) ?? null;
}

/** A signatory without an account signs through an emailed link. */
export async function signWithLink(ctx: ActorContext, token: string, certIds: string[], image: string, save: boolean) {
  const { result, orgId } = await mutate((db) => {
    const signatory = signatoryForToken(db, token);
    if (!signatory) throw new ServiceError("This signing link has expired or is no longer valid. Ask the organization to send a new one.");
    return { result: signTx(db, { ...ctx, organizationId: signatory.organizationId }, signatory, certIds, image, { via: "link", save }), orgId: signatory.organizationId };
  });
  dispatchSignResult(orgId, result);
  return result;
}

export async function issueSigned(ctx: ActorContext, orgId: string, certIds: string[]) {
  const result = await mutate((db) => {
    const org = db.organizations.find((o) => o.id === orgId);
    if (!org) throw new ServiceError("Organization not found");
    return issueSignedTx(db, ctx, org, certIds);
  });
  dispatchSignResult(orgId, result);
  return result;
}

/**
 * Takes a certificate out of signing and back to draft, for example when a mistake is noticed. Signatures already
 * given are discarded; the certificate can be changed and issued again (which asks every signatory again).
 */
export function cancelSigningTx(db: Database, ctx: ActorContext, orgId: string, certId: string) {
  const cert = db.certificates.find((c) => c.id === certId && c.organizationId === orgId);
  if (!cert) throw new ServiceError("Certificate not found");
  if (cert.status !== "pending_signatures") throw new ServiceError("This certificate is not waiting for signatures.");
  const signed = (cert.signatures ?? []).filter((s) => s.status === "signed").map((s) => s.name);
  cert.status = "draft";
  cert.signatures = null;
  cert.signing = null;
  cert.updatedAt = now();
  recordAudit(db, ctx, {
    action: "certificate.signing_cancelled", entityType: "certificate", entityId: cert.id, certificateNumber: cert.certificateNumber, organizationId: orgId,
    previousValue: { status: "pending_signatures", signed }, newValue: { status: "draft" },
  });
  return cert;
}

export async function cancelSigning(ctx: ActorContext, orgId: string, certId: string) {
  return mutate((db) => cancelSigningTx(db, ctx, orgId, certId));
}

// ------------------------------------------------------------------------------------------------ replacing a signatory

/**
 * Puts another signatory in place of one who is unavailable, on the given waiting certificates (all of them when
 * `certIds` is empty). The new signatory is asked to sign; signatures already given by others stay.
 */
export function replaceSignatoryTx(db: Database, ctx: ActorContext, orgId: string, fromId: string, toId: string, certIds: string[]) {
  if (fromId === toId) throw new ServiceError("Choose a different signatory.");
  const org = db.organizations.find((o) => o.id === orgId);
  if (!org) throw new ServiceError("Organization not found");
  const from = db.signatories.find((s) => s.id === fromId && s.organizationId === orgId);
  const to = db.signatories.find((s) => s.id === toId && s.organizationId === orgId);
  if (!from) throw new ServiceError("Signatory not found");
  if (!to || !to.active) throw new ServiceError("Choose an active signatory.");
  if (!contactOf(db, to)) throw new ServiceError(`${to.name} cannot be reached: give them an email address or link them to a team member.`);
  const wanted = new Set(certIds);
  const targets = pendingFor(db, from).filter((c) => !wanted.size || wanted.has(c.id));
  if (!targets.length) throw new ServiceError("No certificate waits for this signatory.");
  const clash = targets.find((c) => c.signatures!.some((s) => s.signatoryId === toId));
  if (clash) throw new ServiceError(`${to.name} already signs ${clash.certificateNumber}. Choose someone else.`);
  const at = now();
  for (const cert of targets) {
    const entry = cert.signatures!.find((s) => s.signatoryId === fromId && s.status === "pending")!;
    entry.replaced = [...(entry.replaced ?? []), { signatoryId: fromId, name: entry.name, at, by: ctx.user?.id ?? "api" }];
    Object.assign(entry, { signatoryId: toId, name: to.name, designation: to.designation, requestedAt: at, notifiedAt: null, remindersSent: 0, lastReminderAt: null });
    cert.updatedAt = at;
    recordAudit(db, ctx, {
      action: "certificate.signatory_replaced", entityType: "certificate", entityId: cert.id, certificateNumber: cert.certificateNumber, organizationId: orgId,
      previousValue: { signatory: from.name }, newValue: { signatory: to.name, designation: to.designation },
    });
  }
  notifySignatoriesTx(db, org, targets);
  return targets.length;
}

export async function replaceSignatory(ctx: ActorContext, orgId: string, fromId: string, toId: string, certIds: string[]) {
  return mutate((db) => replaceSignatoryTx(db, ctx, orgId, fromId, toId, certIds));
}

/** Sends a signatory a reminder now (from the Signatures page). Does not count towards the automatic reminders. */
export async function remindSignatory(ctx: ActorContext, orgId: string, signatoryId: string) {
  return mutate((db) => {
    const org = db.organizations.find((o) => o.id === orgId);
    const signatory = db.signatories.find((s) => s.id === signatoryId && s.organizationId === orgId);
    if (!org || !signatory) throw new ServiceError("Signatory not found");
    const certs = pendingFor(db, signatory);
    if (!certs.length) throw new ServiceError("No certificate waits for this signatory.");
    if (!tellSignatoryTx(db, org, signatory, certs, "reminder")) throw new ServiceError(`${signatory.name} cannot be reached: give them an email address or link them to a team member.`);
    const at = now();
    for (const cert of certs) {
      for (const e of cert.signatures!) {
        if (e.signatoryId !== signatoryId || e.status !== "pending") continue;
        e.notifiedAt ??= at;
        e.lastReminderAt = at; // the next automatic reminder waits a full interval again
      }
    }
    recordAudit(db, ctx, { action: "signatory.reminded", entityType: "signatory", entityId: signatoryId, organizationId: orgId, metadata: { certificates: certs.length } });
    return certs.length;
  });
}

// ------------------------------------------------------------------------------------------------ reminders job

/**
 * Daily job: tells signatories who were never told (a bulk batch that was interrupted) and reminds those whose
 * signature is still missing REMINDER_AFTER_MS after the request or the last reminder, at most REMINDERS_MAX times.
 * Safe to run twice: a reminder is only sent when the last one is old enough.
 */
export function signatureRemindersTx(db: Database, at = new Date()) {
  let sent = 0;
  const due = at.getTime() - REMINDER_AFTER_MS + 60_000;
  const busyJobs = new Set(db.jobs.filter((j) => j.status === "queued" || j.status === "processing").map((j) => j.id));
  for (const org of db.organizations) {
    const certs = waitingCertificates(db, org.id).filter((c) => !c.batchId || !busyJobs.has(c.batchId));
    if (!certs.length) continue;
    sent += notifySignatoriesTx(db, org, certs);
    const bySignatory = new Map<string, Certificate[]>();
    for (const cert of certs) {
      for (const e of cert.signatures!) {
        if (e.status !== "pending" || !e.notifiedAt || e.remindersSent >= REMINDERS_MAX) continue;
        if (Date.parse(e.lastReminderAt ?? e.notifiedAt) > due) continue;
        bySignatory.set(e.signatoryId, [...(bySignatory.get(e.signatoryId) ?? []), cert]);
      }
    }
    for (const [signatoryId, list] of bySignatory) {
      const signatory = db.signatories.find((s) => s.id === signatoryId);
      if (!signatory || !tellSignatoryTx(db, org, signatory, list, "reminder")) continue;
      sent++;
      for (const cert of list) {
        for (const e of cert.signatures!) {
          if (e.signatoryId !== signatoryId || e.status !== "pending") continue;
          e.remindersSent++;
          e.lastReminderAt = at.toISOString();
        }
      }
    }
  }
  return sent;
}

export async function runSignatureReminders() {
  return mutate((db) => signatureRemindersTx(db));
}
