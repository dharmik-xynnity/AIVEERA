import { describe, expect, it } from "vitest";
import { DEFAULT_DESIGN, DEFAULT_EMAIL_TEMPLATES } from "@/lib/defaults";
import type { ApprovalPolicy, BulkJob, Database, EmailTemplate } from "@/lib/types";
import { createCertificateTx, type CertificateInput } from "@/lib/services/certificates";
import { needsApproval, pendingApprovalCount, pendingBatches, pendingCertificates, requestBatchApprovalTx } from "@/lib/services/approvals";
import { approveBatchTx, approveCertificateTx, issueBatchChunkTx, rejectBatchTx, rejectCertificateTx } from "@/lib/services/approval-queue";
import { effectiveStatus, isIssued } from "@/lib/certificate/status";
import { makeDb, makeOrg, makeUser } from "./fixtures";

const now = new Date().toISOString();
const emailTemplate = (key: string): EmailTemplate => ({ key, name: key, description: "", subject: `${key} {{item}}`, body: "Hi {{name}}", variables: [], updatedAt: now });

function setup(policy: ApprovalPolicy) {
  const org = makeOrg("o", { settings: { ...makeOrg("o").settings, approval: policy } });
  const db = makeDb({
    organizations: [org],
    users: [
      makeUser("requester", "o"),
      makeUser("approver", "o"),
      makeUser("staff", "o", { role: "staff", permissions: ["certificates.issue"] }),
      makeUser("staff-approver", "o", { role: "staff", permissions: ["certificates.approve"] }),
    ],
    templates: [
      { id: "t1", organizationId: "o", name: "Course", type: "course", description: "", status: "active", design: structuredClone(DEFAULT_DESIGN), version: 1, createdBy: "requester", createdAt: now, updatedAt: now },
      { id: "t2", organizationId: "o", name: "Award", type: "award", description: "", status: "active", design: structuredClone(DEFAULT_DESIGN), version: 1, createdBy: "requester", createdAt: now, updatedAt: now },
    ],
    emailTemplates: [
      ...DEFAULT_EMAIL_TEMPLATES.map((t) => ({ ...t, updatedAt: now })),
      emailTemplate("approval_requested"), emailTemplate("approval_approved"), emailTemplate("approval_rejected"),
    ],
  });
  db.memberships = db.users.map((u) => ({
    id: `m-${u.id}`, userId: u.id, organizationId: "o", role: u.role === "staff" ? "staff" : "org_admin", status: "active", permissions: u.permissions, createdAt: now, updatedAt: now,
  }));
  return { db, org };
}

const ctx = (id: string) => ({ user: { id, name: `User ${id}` }, organizationId: "o", client: null });

function input(extra: Partial<CertificateInput> = {}): CertificateInput {
  return {
    templateId: "t1", recipientName: "Jane Doe", recipientEmail: "jane@example.com", recipientExternalId: null, title: "Course completion",
    description: "Completed the course", type: "course", courseName: null, courseDuration: null, grade: null, credentialLevel: null,
    issuerName: "Issuer", issuerDesignation: "", issuedAt: "2026-12-01", expiresAt: null, metadata: {}, ...extra,
  };
}

const emailsTo = (db: Database, to: string) => db.newEmails.filter((e) => e.to === to).map((e) => e.template);
const notified = (db: Database) => db.sql.filter((q) => q.text.startsWith("INSERT INTO user_notifications")).map((q) => q.params[1]);
const actions = (db: Database) => db.newAuditLogs.map((a) => a.action);

describe("approval policy", () => {
  it("applies to everything, bulk batches only, or chosen templates", () => {
    const org = (approval: ApprovalPolicy) => makeOrg("o", { settings: { ...makeOrg("o").settings, approval } });
    expect(needsApproval(makeOrg("o"), { bulk: true, templateId: "t1" })).toBe(false);
    expect(needsApproval(org({ mode: "all", templateIds: [] }), { bulk: false, templateId: "t1" })).toBe(true);
    expect(needsApproval(org({ mode: "bulk", templateIds: [] }), { bulk: false, templateId: "t1" })).toBe(false);
    expect(needsApproval(org({ mode: "bulk", templateIds: [] }), { bulk: true, templateId: "t1" })).toBe(true);
    expect(needsApproval(org({ mode: "templates", templateIds: ["t2"] }), { bulk: true, templateId: "t1" })).toBe(false);
    expect(needsApproval(org({ mode: "templates", templateIds: ["t2"] }), { bulk: false, templateId: "t2" })).toBe(true);
  });
});

describe("single certificate approval", () => {
  it("does not issue or email until another person approves", () => {
    const { db, org } = setup({ mode: "all", templateIds: [] });
    const cert = createCertificateTx(db, ctx("requester"), org, input(), { issue: true, sendEmail: true });
    expect(cert.status).toBe("pending_approval");
    expect(isIssued(cert)).toBe(false);
    expect(effectiveStatus(cert)).toBe("pending_approval");
    expect(cert.certificateHash).toBeNull();
    expect(emailsTo(db, "jane@example.com")).toEqual([]);
    expect(actions(db)).toContain("certificate.approval_requested");
    // every approver but the requester is told, in the app and by email; staff without the permission are not
    expect(notified(db).sort()).toEqual(["approver", "staff-approver"]);
    expect(emailsTo(db, "approver@example.com")).toEqual(["approval_requested"]);
    expect(emailsTo(db, "requester@example.com")).toEqual([]);
    expect(pendingCertificates(db, "o").map((c) => c.id)).toEqual([cert.id]);
    expect(pendingApprovalCount(db, "o")).toBe(1);

    expect(() => approveCertificateTx(db, ctx("requester"), org, cert.id)).toThrow(/someone else/);
    expect(() => approveCertificateTx(db, ctx("staff"), org, cert.id)).toThrow(/permission/);

    db.sql = [];
    const { cert: approved } = approveCertificateTx(db, ctx("staff-approver"), org, cert.id, "Looks right");
    expect(approved.status).toBe("issued");
    expect(approved.certificateHash).toBeTruthy();
    expect(approved.issuedBy).toBe("staff-approver");
    expect(approved.approval).toMatchObject({ decision: "approved", decidedBy: "staff-approver", comment: "Looks right" });
    expect(emailsTo(db, "jane@example.com")).toEqual(["certificate_issued"]);
    expect(actions(db)).toEqual(expect.arrayContaining(["certificate.approved", "certificate.issued"]));
    expect(notified(db)).toEqual(["requester"]);
    expect(emailsTo(db, "requester@example.com")).toEqual(["approval_approved"]);
    expect(pendingApprovalCount(db, "o")).toBe(0);
  });

  it("rejecting needs a comment and puts the certificate back in draft", () => {
    const { db, org } = setup({ mode: "all", templateIds: [] });
    const cert = createCertificateTx(db, ctx("requester"), org, input(), { issue: true, sendEmail: true });
    expect(() => rejectCertificateTx(db, ctx("approver"), org, cert.id, " ")).toThrow(/why/);
    rejectCertificateTx(db, ctx("approver"), org, cert.id, "Wrong course name");
    expect(cert.status).toBe("draft");
    expect(cert.approval).toMatchObject({ decision: "rejected", decidedBy: "approver", comment: "Wrong course name" });
    expect(actions(db)).toContain("certificate.rejected");
    expect(emailsTo(db, "requester@example.com")).toEqual(["approval_rejected"]);
    expect(emailsTo(db, "jane@example.com")).toEqual([]);
    expect(() => approveCertificateTx(db, ctx("approver"), org, cert.id)).toThrow(/not waiting/);
  });

  it("issues straight away when the template does not need approval", () => {
    const { db, org } = setup({ mode: "templates", templateIds: ["t2"] });
    expect(createCertificateTx(db, ctx("requester"), org, input(), { issue: true, sendEmail: false }).status).toBe("issued");
    expect(createCertificateTx(db, ctx("requester"), org, input({ templateId: "t2" }), { issue: true, sendEmail: false }).status).toBe("pending_approval");
  });

  it("replaces the original only once the replacement is approved", () => {
    const { db, org } = setup({ mode: "off", templateIds: [] });
    const original = createCertificateTx(db, ctx("requester"), org, input(), { issue: true, sendEmail: false });
    org.settings.approval = { mode: "all", templateIds: [] };
    const replacement = createCertificateTx(db, ctx("requester"), org, input({ recipientName: "Jane A. Doe" }), { issue: true, sendEmail: false, replacesId: original.id });
    expect(replacement.status).toBe("pending_approval");
    expect(original.status).toBe("issued");
    approveCertificateTx(db, ctx("approver"), org, replacement.id);
    expect(replacement.status).toBe("issued");
    expect(original.status).toBe("replaced");
    expect(original.replacedById).toBe(replacement.id);
  });
});

describe("bulk batch approval", () => {
  function batch(policy: ApprovalPolicy) {
    const { db, org } = setup(policy);
    const job: BulkJob = {
      id: "job1", organizationId: "o", type: "bulk_issue", status: "processing", templateId: "t1", total: 3, processed: 0, succeeded: 0, failed: 0,
      errors: [], certificateIds: [], options: { issue: true, sendEmail: true }, createdBy: "requester", createdAt: now, completedAt: null,
    };
    db.jobs.push(job);
    const certs = ["Ann", "Bob", "Cy"].map((name) =>
      createCertificateTx(db, ctx("requester"), org, input({ recipientName: name, recipientEmail: `${name.toLowerCase()}@example.com` }), { issue: true, sendEmail: true, batchId: job.id }));
    job.status = "completed";
    return { db, org, job, certs };
  }

  it("asks once for the whole batch and issues every certificate after approval", () => {
    const { db, org, job, certs } = batch({ mode: "bulk", templateIds: [] });
    expect(certs.every((c) => c.status === "pending_approval")).toBe(true);
    expect(actions(db)).not.toContain("certificate.approval_requested");
    expect(requestBatchApprovalTx(db, ctx("requester"), org, job)).toBe(3);
    expect(actions(db).filter((a) => a === "certificate.approval_requested")).toHaveLength(1);
    expect(emailsTo(db, "approver@example.com")).toEqual(["approval_requested"]);
    // batch members are not approved one by one
    expect(pendingCertificates(db, "o")).toEqual([]);
    expect(pendingBatches(db, "o").map((b) => b.pending.length)).toEqual([3]);
    expect(() => approveCertificateTx(db, ctx("approver"), org, certs[0].id)).toThrow(/batch/);
    expect(() => approveBatchTx(db, ctx("requester"), org, job.id)).toThrow(/someone else/);

    approveBatchTx(db, ctx("approver"), org, job.id, "OK");
    expect(job.approval).toMatchObject({ decision: "approved", decidedBy: "approver" });
    expect(issueBatchChunkTx(db, ctx("approver"), org, job.id, 2)).toMatchObject({ remaining: 1 });
    expect(issueBatchChunkTx(db, ctx("approver"), org, job.id, 2)).toMatchObject({ remaining: 0 });
    expect(certs.every((c) => c.status === "issued")).toBe(true);
    expect(emailsTo(db, "ann@example.com")).toEqual(["certificate_issued"]);
    expect(pendingBatches(db, "o")).toEqual([]);
  });

  it("rejecting a batch puts all of its certificates back in draft", () => {
    const { db, org, job, certs } = batch({ mode: "all", templateIds: [] });
    requestBatchApprovalTx(db, ctx("requester"), org, job);
    rejectBatchTx(db, ctx("approver"), org, job.id, "Wrong template");
    expect(certs.every((c) => c.status === "draft" && c.approval?.comment === "Wrong template")).toBe(true);
    expect(job.approval?.decision).toBe("rejected");
    expect(() => approveBatchTx(db, ctx("approver"), org, job.id)).toThrow(/rejected/);
    expect(emailsTo(db, "requester@example.com")).toEqual(["approval_rejected"]);
  });

  it("is not needed for single certificates when only bulk batches need approval", () => {
    const { db, org } = setup({ mode: "bulk", templateIds: [] });
    expect(createCertificateTx(db, ctx("requester"), org, input(), { issue: true, sendEmail: false }).status).toBe("issued");
  });
});
