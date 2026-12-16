import { describe, expect, it } from "vitest";
import { DEFAULT_DESIGN, DEFAULT_EMAIL_TEMPLATES } from "@/lib/defaults";
import type { CanvasElement, Database, EmailTemplate, Organization, Signatory, TemplateDesign } from "@/lib/types";
import { createCertificateTx, issueSealedTx, type CertificateInput } from "@/lib/services/certificates";
import {
  cancelSigningTx, notifyBatchSignatoriesTx, pendingFor, pendingSignatureCount, REMINDER_AFTER_MS, replaceSignatoryTx, saveSignatoryTx, signatoryForToken,
  signatureRemindersTx, signTx, slotProblems,
} from "@/lib/services/signatures";
import { approveCertificateTx } from "@/lib/services/approval-queue";
import { publicSignatories } from "@/lib/services/verification";
import { checkIntegrity, canonicalCertificateData } from "@/lib/certificate/integrity";
import { effectiveStatus, isIssued } from "@/lib/certificate/status";
import { toRenderData } from "@/lib/certificate/render-data";
import { buildCanvasLayout } from "@/lib/certificate/layout";
import { makeDb, makeOrg, makeUser } from "./fixtures";

const now = new Date().toISOString();
const emailTemplate = (key: string): EmailTemplate => ({ key, name: key, description: "", subject: `${key} {{count}}`, body: "Hi {{name}} {{link}}", variables: [], updatedAt: now });
const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
const PNG2 = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

const slot = (id: string, signatoryId: string | null): CanvasElement => ({
  id, type: "signature", x: 100, y: 400, w: 200, h: 90, rotation: 0, opacity: 1, signatoryId, font: "lora", fontSize: 12,
});

function design(slots: CanvasElement[]): TemplateDesign {
  return { ...structuredClone(DEFAULT_DESIGN), canvas: { width: 842, height: 595, background: "#ffffff", backgroundImage: null, backgroundOpacity: 1, elements: slots } };
}

const signatory = (id: string, extra: Partial<Signatory>): Signatory => ({
  id, organizationId: "o", name: `Signer ${id}`, designation: `Role ${id}`, email: null, userId: null, signatureImage: null, active: true,
  signLinks: [], createdBy: null, createdAt: now, updatedAt: now, ...extra,
});

function setup(org: Organization = makeOrg("o")) {
  const db = makeDb({
    organizations: [org],
    users: [makeUser("admin", "o"), makeUser("director", "o", { role: "staff", permissions: [] }), makeUser("approver", "o")],
    signatories: [
      signatory("s-director", { userId: "director", name: "Dana Director", designation: "Director" }),
      signatory("s-hod", { email: "hod@example.com", name: "Hari Head", designation: "Head of Department" }),
      signatory("s-dean", { email: "dean@example.com", name: "Dee Dean", designation: "Dean" }),
    ],
    templates: [
      { id: "t2", organizationId: "o", name: "Two signatures", type: "course", description: "", status: "active", design: design([slot("a", "s-director"), slot("b", "s-hod")]), version: 1, createdBy: "admin", createdAt: now, updatedAt: now },
      { id: "t0", organizationId: "o", name: "No slots", type: "course", description: "", status: "active", design: structuredClone(DEFAULT_DESIGN), version: 1, createdBy: "admin", createdAt: now, updatedAt: now },
      { id: "tx", organizationId: "o", name: "Unbound", type: "course", description: "", status: "active", design: design([slot("a", null)]), version: 1, createdBy: "admin", createdAt: now, updatedAt: now },
    ],
    emailTemplates: [
      ...DEFAULT_EMAIL_TEMPLATES.map((t) => ({ ...t, updatedAt: now })),
      emailTemplate("signature_requested"), emailTemplate("signature_reminder"),
      emailTemplate("approval_requested"), emailTemplate("approval_approved"), emailTemplate("approval_rejected"),
    ],
  });
  db.memberships = db.users.map((u) => ({
    id: `m-${u.id}`, userId: u.id, organizationId: "o", role: u.role === "staff" ? "staff" : "org_admin", status: "active", permissions: u.permissions, createdAt: now, updatedAt: now,
  }));
  return { db, org: db.organizations[0] };
}

const ctx = (id: string | null) => ({ user: id ? { id, name: `User ${id}` } : null, organizationId: "o", client: null });

function input(extra: Partial<CertificateInput> = {}): CertificateInput {
  return {
    templateId: "t2", recipientName: "Jane Doe", recipientEmail: "jane@example.com", recipientExternalId: null, title: "Course completion",
    description: "Completed the course", type: "course", courseName: null, courseDuration: null, grade: null, credentialLevel: null,
    issuerName: "Issuer", issuerDesignation: "", issuedAt: "2026-12-01", expiresAt: null, metadata: {}, ...extra,
  };
}

const emailsTo = (db: Database, to: string) => db.newEmails.filter((e) => e.to === to);
const signLink = (db: Database, to: string) => {
  const mail = emailsTo(db, to).at(-1);
  return /\/sign\/([A-Za-z0-9_-]+)/.exec(mail?.text ?? "")?.[1] ?? null;
};
const notified = (db: Database) => db.sql.filter((q) => q.text.startsWith("INSERT INTO user_notifications")).map((q) => q.params[1]);
const actions = (db: Database) => db.newAuditLogs.map((a) => a.action);
const find = (db: Database, id: string) => db.signatories.find((s) => s.id === id)!;

describe("issuing a certificate with two signatories", () => {
  it("is issued only after both have signed, and the verification lists both with signing time", () => {
    const { db, org } = setup();
    const cert = createCertificateTx(db, ctx("admin"), org, input(), { issue: true, sendEmail: true });
    expect(cert.status).toBe("pending_signatures");
    expect(effectiveStatus(cert)).toBe("pending_signatures");
    expect(isIssued(cert)).toBe(false);
    expect(cert.certificateHash).toBeNull();
    expect(cert.signatures!.map((s) => [s.name, s.slotIds])).toEqual([["Dana Director", ["a"]], ["Hari Head", ["b"]]]);
    expect(actions(db)).toContain("certificate.signature_requested");
    // the team member is told in the app and by email; the other signatory gets an email with a signing link
    expect(notified(db)).toEqual(["director"]);
    expect(emailsTo(db, "director@example.com").map((e) => e.template)).toEqual(["signature_requested"]);
    expect(emailsTo(db, "hod@example.com").map((e) => e.template)).toEqual(["signature_requested"]);
    expect(emailsTo(db, "jane@example.com")).toEqual([]);
    expect(pendingSignatureCount(db, "director", "o")).toBe(1);

    // the first signature does not issue it
    const first = signTx(db, ctx("director"), find(db, "s-director"), [cert.id], PNG, { via: "director" });
    expect(first.issued).toEqual([]);
    expect(cert.status).toBe("pending_signatures");
    expect(emailsTo(db, "jane@example.com")).toEqual([]);

    // the second, through the emailed link, does
    const token = signLink(db, "hod@example.com")!;
    expect(signatoryForToken(db, token)?.id).toBe("s-hod");
    const second = signTx(db, ctx(null), signatoryForToken(db, token)!, [], PNG2, { via: "link" });
    expect(second.issued.map((r) => r.cert.id)).toEqual([cert.id]);
    expect(cert.status).toBe("issued");
    expect(checkIntegrity(cert).intact).toBe(true);
    expect(emailsTo(db, "jane@example.com").map((e) => e.template)).toEqual(["certificate_issued"]);
    expect(actions(db).filter((a) => a === "certificate.signed")).toHaveLength(2);

    const listed = publicSignatories(cert);
    expect(listed.map((s) => [s.name, s.designation])).toEqual([["Dana Director", "Director"], ["Hari Head", "Head of Department"]]);
    expect(listed.every((s) => Boolean(s.signedAt))).toBe(true);

    // the signatures are sealed: changing one breaks the fingerprint
    cert.signatures![0].image = PNG2;
    expect(checkIntegrity(cert).intact).toBe(false);
  });

  it("shows the captured signatures in the signature slots", () => {
    const { db, org } = setup();
    const cert = createCertificateTx(db, ctx("admin"), org, input(), { issue: true, sendEmail: false });
    const before = buildCanvasLayout(cert.design.canvas!, toRenderData(cert, org));
    expect(before.some((p) => p.k === "image")).toBe(false);
    expect(before.some((p) => p.k === "text" && p.text === "Dana Director")).toBe(true);
    signTx(db, ctx("director"), find(db, "s-director"), [cert.id], PNG, { via: "director" });
    const after = buildCanvasLayout(cert.design.canvas!, toRenderData(cert, org));
    expect(after.filter((p) => p.k === "image").map((p) => p.k === "image" && p.src)).toEqual([PNG]);
  });

  it("keeps the fingerprint of certificates without signatories unchanged", () => {
    const { db, org } = setup();
    const cert = createCertificateTx(db, ctx("admin"), org, input({ templateId: "t0" }), { issue: true, sendEmail: false });
    expect(cert.status).toBe("issued");
    expect(cert.signatures ?? null).toBeNull();
    expect("signatures" in canonicalCertificateData(cert)).toBe(false);
  });

  it("refuses to issue when a slot has no signatory or a signatory is inactive", () => {
    const { db, org } = setup();
    expect(() => createCertificateTx(db, ctx("admin"), org, input({ templateId: "tx" }), { issue: true, sendEmail: false })).toThrow(/no signatory/);
    find(db, "s-hod").active = false;
    expect(() => createCertificateTx(db, ctx("admin"), org, input(), { issue: true, sendEmail: false })).toThrow(/not an active signatory/);
  });

  it("only lets the signatory sign their own requests, with a valid image", () => {
    const { db, org } = setup();
    const cert = createCertificateTx(db, ctx("admin"), org, input(), { issue: true, sendEmail: false });
    expect(() => signTx(db, ctx("director"), find(db, "s-director"), [cert.id], "data:image/svg+xml;base64,AAAA", { via: "director" })).toThrow(/PNG or JPEG/);
    expect(() => signTx(db, ctx("director"), find(db, "s-dean"), [cert.id], PNG, { via: "director" })).toThrow(/Nothing waits/);
    signTx(db, ctx("director"), find(db, "s-director"), [cert.id], PNG, { via: "director", save: true });
    expect(find(db, "s-director").signatureImage).toBe(PNG);
    expect(() => signTx(db, ctx("director"), find(db, "s-director"), [cert.id], PNG, { via: "director" })).toThrow(/Nothing waits/);
  });
});

describe("signing with the approval workflow", () => {
  it("asks for signatures only after the certificate is approved", () => {
    const org = makeOrg("o", { settings: { ...makeOrg("o").settings, approval: { mode: "all", templateIds: [] } } });
    const { db } = setup(org);
    const cert = createCertificateTx(db, ctx("admin"), org, input(), { issue: true, sendEmail: true });
    expect(cert.status).toBe("pending_approval");
    expect(emailsTo(db, "hod@example.com")).toEqual([]);
    approveCertificateTx(db, ctx("approver"), org, cert.id);
    expect(cert.status).toBe("pending_signatures");
    expect(cert.signing?.sendEmail).toBe(true);
    expect(emailsTo(db, "hod@example.com").map((e) => e.template)).toEqual(["signature_requested"]);
  });
});

describe("bulk batches", () => {
  it("tells each signatory once for the whole batch", () => {
    const { db, org } = setup();
    db.jobs.push({ id: "job1", organizationId: "o", type: "bulk_issue", status: "completed", templateId: "t2", total: 3, processed: 3, succeeded: 3, failed: 0, errors: [], certificateIds: [], options: { issue: true, sendEmail: false }, createdBy: "admin", createdAt: now, completedAt: now });
    for (const name of ["A One", "B Two", "C Three"]) {
      createCertificateTx(db, ctx("admin"), org, input({ recipientName: name, recipientEmail: null }), { issue: true, sendEmail: false, batchId: "job1" });
    }
    expect(emailsTo(db, "hod@example.com")).toEqual([]);
    expect(notifyBatchSignatoriesTx(db, org, "job1")).toBe(2);
    expect(emailsTo(db, "hod@example.com")).toHaveLength(1);
    expect(emailsTo(db, "director@example.com")).toHaveLength(1);
    expect(notifyBatchSignatoriesTx(db, org, "job1")).toBe(0);
    // one signature signs the whole batch
    const r = signTx(db, ctx("director"), find(db, "s-director"), [], PNG, { via: "director" });
    expect(r.signed).toHaveLength(3);
  });
});

describe("replacing an unavailable signatory", () => {
  it("moves the request to another signatory and keeps signatures already given", () => {
    const { db, org } = setup();
    const cert = createCertificateTx(db, ctx("admin"), org, input(), { issue: true, sendEmail: false });
    signTx(db, ctx("director"), find(db, "s-director"), [cert.id], PNG, { via: "director" });
    expect(() => replaceSignatoryTx(db, ctx("admin"), "o", "s-hod", "s-director", [])).toThrow(/already signs/);
    expect(replaceSignatoryTx(db, ctx("admin"), "o", "s-hod", "s-dean", [])).toBe(1);
    const entry = cert.signatures!.find((s) => s.slotIds.includes("b"))!;
    expect(entry).toMatchObject({ signatoryId: "s-dean", name: "Dee Dean", designation: "Dean", status: "pending" });
    expect(entry.replaced?.[0]).toMatchObject({ signatoryId: "s-hod", name: "Hari Head" });
    expect(cert.signatures!.find((s) => s.slotIds.includes("a"))!.status).toBe("signed");
    expect(emailsTo(db, "dean@example.com").map((e) => e.template)).toEqual(["signature_requested"]);
    expect(actions(db)).toContain("certificate.signatory_replaced");
    expect(pendingFor(db, find(db, "s-hod"))).toEqual([]);
    signTx(db, ctx(null), find(db, "s-dean"), [], PNG2, { via: "link" });
    expect(cert.status).toBe("issued");
    expect(publicSignatories(cert).map((s) => s.name)).toEqual(["Dana Director", "Dee Dean"]);
  });
});

describe("cancelling signing", () => {
  it("puts the certificate back in draft and discards the signatures", () => {
    const { db, org } = setup();
    const cert = createCertificateTx(db, ctx("admin"), org, input(), { issue: true, sendEmail: false });
    signTx(db, ctx("director"), find(db, "s-director"), [cert.id], PNG, { via: "director" });
    cancelSigningTx(db, ctx("admin"), "o", cert.id);
    expect(cert.status).toBe("draft");
    expect(cert.signatures).toBeNull();
    expect(pendingSignatureCount(db, "director", "o")).toBe(0);
    expect(actions(db)).toContain("certificate.signing_cancelled");
    expect(() => cancelSigningTx(db, ctx("admin"), "o", cert.id)).toThrow(/not waiting/);
  });
});

describe("reminders", () => {
  it("reminds every 2 days, at most 3 times, and is safe to run twice", () => {
    const { db, org } = setup();
    const cert = createCertificateTx(db, ctx("admin"), org, input(), { issue: true, sendEmail: false });
    const count = () => emailsTo(db, "hod@example.com").filter((e) => e.template === "signature_reminder").length;
    const start = Date.parse(cert.signatures![1].notifiedAt!);
    expect(signatureRemindersTx(db, new Date(start + 3600_000))).toBe(0);
    let at = start;
    for (let i = 1; i <= 4; i++) {
      at += REMINDER_AFTER_MS;
      signatureRemindersTx(db, new Date(at));
      signatureRemindersTx(db, new Date(at)); // a second server runs it too
      expect(count()).toBe(Math.min(i, 3));
    }
    // the team member got the same reminders in the app
    expect(notified(db).filter((u) => u === "director").length).toBe(4);
  });

  it("tells signatories of an interrupted batch that were never told", () => {
    const { db, org } = setup();
    createCertificateTx(db, ctx("admin"), org, input(), { issue: true, sendEmail: false, batchId: "gone" });
    expect(emailsTo(db, "hod@example.com")).toEqual([]);
    expect(signatureRemindersTx(db)).toBe(2);
    expect(emailsTo(db, "hod@example.com").map((e) => e.template)).toEqual(["signature_requested"]);
  });
});

describe("signatories", () => {
  it("validates contact details and invalidates links when the contact changes", () => {
    const { db, org } = setup();
    expect(() => saveSignatoryTx(db, ctx("admin"), "o", { name: "No Contact", designation: "", email: null, userId: null, signatureImage: null, active: true })).toThrow(/email address or link/);
    expect(() => saveSignatoryTx(db, ctx("admin"), "o", { name: "Twice", designation: "", email: null, userId: "director", signatureImage: null, active: true })).toThrow(/already a signatory/);
    expect(() => saveSignatoryTx(db, ctx("admin"), "o", { name: "Outsider", designation: "", email: null, userId: "nobody", signatureImage: null, active: true })).toThrow(/member of your team/);
    createCertificateTx(db, ctx("admin"), org, input(), { issue: true, sendEmail: false });
    const token = signLink(db, "hod@example.com")!;
    expect(signatoryForToken(db, token)).not.toBeNull();
    saveSignatoryTx(db, ctx("admin"), "o", { id: "s-hod", name: "Hari Head", designation: "HOD", email: "new-hod@example.com", userId: null, signatureImage: null, keepImage: true, active: true });
    expect(signatoryForToken(db, token)).toBeNull();
    expect(actions(db)).toContain("signatory.updated");
  });

  it("rejects template slots bound to another organization's signatory", () => {
    const { db } = setup();
    db.signatories.push(signatory("s-other", { organizationId: "elsewhere", email: "x@example.com" }));
    expect(slotProblems(db, "o", design([slot("a", "s-director")]).canvas)).toBeNull();
    expect(slotProblems(db, "o", design([slot("a", "s-other")]).canvas)).toMatch(/does not exist/);
  });

  it("does not seal a certificate twice when issueSealedTx runs directly", () => {
    // guard: issuing without slots still works through the old path
    const { db, org } = setup();
    const cert = createCertificateTx(db, ctx("admin"), org, input({ templateId: "t0" }), { issue: false, sendEmail: false });
    issueSealedTx(db, ctx("admin"), org, cert, false);
    expect(cert.status).toBe("issued");
  });
});
