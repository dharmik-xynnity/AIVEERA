import { beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_EMAIL_TEMPLATES } from "@/lib/defaults";
import { makeDb, makeOrg, makeUser } from "./fixtures";
import type { CertificateTemplate, Database } from "@/lib/types";
import type { CertificateInput } from "@/lib/services/certificates";

process.env.AUTH_SECRET ??= "test-secret-for-scheduled-issuance-0123456789";

let memDb: Database;
const sqlCalls: { text: string; params: unknown[] }[] = [];
let mockBilling: { status: string; provider: string; currentPeriodEnd: string | null } | null = null;
let mockSqlHandler: ((text: string, params: unknown[]) => { rows: unknown[]; rowCount: number }) | null = null;

vi.mock("@/lib/db/store", () => ({
  getDb: vi.fn(async () => memDb),
  mutate: vi.fn(async (fn: (db: Database) => unknown) => fn(memDb)),
}));

vi.mock("@/lib/db/postgres", () => ({
  sqlQuery: vi.fn(async (text: string, params: unknown[] = []) => {
    sqlCalls.push({ text, params });
    if (mockSqlHandler) return mockSqlHandler(text, params);
    return { rows: [], rowCount: 0 };
  }),
}));

vi.mock("@/lib/services/billing", () => ({
  billingAccount: vi.fn(async () => mockBilling),
}));

vi.mock("@/lib/services/webhooks", () => ({
  dispatchWebhook: vi.fn(),
}));

const { updateDraft } = await import("@/lib/services/certificates");
const { approveCertificate } = await import("@/lib/services/approval-queue");
const {
  addExpiryMonths,
  cancelScheduledBulkJob,
  cancelScheduledCertificate,
  checkPlanActiveAtRun,
  createRecurringSchedule,
  localDateTimeToUtc,
  nextRecurrenceAt,
  rescheduleCertificate,
  runDueScheduledIssuance,
  scheduleCertificate,
  setScheduleStatus,
  startScheduledBulkJob,
  validateFutureSchedule,
} = await import("@/lib/services/scheduled-issuance");

function makeTemplate(orgId: string): CertificateTemplate {
  return {
    id: "tpl1",
    organizationId: orgId,
    name: "Default Template",
    type: "course-completion",
    status: "active",
    design: {
      palette: { primary: "#1d4ed8", accent: "#b8860b", background: "#ffffff", text: "#0f172a" },
      layout: "classic",
      showQr: true,
      showLogo: true,
      showSignature: true,
      fields: [],
    },
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  } as unknown as CertificateTemplate;
}

function certInput(over: Partial<CertificateInput> = {}): CertificateInput {
  return {
    templateId: "tpl1",
    recipientName: "Alice",
    recipientEmail: "alice@example.com",
    recipientExternalId: null,
    title: "Cloud Security",
    description: "Completed",
    type: "course-completion",
    courseName: null,
    courseDuration: null,
    grade: null,
    credentialLevel: null,
    metadata: {},
    issuerName: "Admin",
    issuerDesignation: "",
    issuedAt: "2027-01-10",
    expiresAt: null,
    ...over,
  };
}

function seedBaseDb(orgOverrides: Parameters<typeof makeOrg>[1] = {}) {
  const org = makeOrg("org1", { planId: "free", ...orgOverrides });
  const admin = makeUser("u_admin", "org1", { role: "org_admin", email: "admin@org1.example" });
  const tpl = makeTemplate("org1");
  memDb = makeDb({
    organizations: [org],
    users: [admin],
    memberships: [
      { id: "m1", userId: admin.id, organizationId: org.id, role: "org_admin", permissions: [], status: "active", createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() },
    ],
    templates: [tpl],
    emailTemplates: [
      ...DEFAULT_EMAIL_TEMPLATES.map((t) => ({ ...t, updatedAt: new Date().toISOString() })),
      ...(["approval_requested", "approval_approved", "approval_rejected"] as const).map((key) => ({
        key, name: key, description: "", subject: `${key} {{item}}`, body: "Hi {{name}}", variables: [], updatedAt: new Date().toISOString(),
      })),
    ],
    recipients: [
      { id: "r1", organizationId: org.id, name: "Alice", email: "alice@example.com", phone: "", externalId: null, department: "", program: "Security", createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() },
      { id: "r2", organizationId: org.id, name: "Bob", email: "bob@example.com", phone: "", externalId: null, department: "", program: "Security", createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() },
      { id: "r3", organizationId: org.id, name: "Cara", email: "cara@example.com", phone: "", externalId: null, department: "", program: "Security", createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() },
    ],
    recipientGroups: [
      { id: "grp1", organizationId: org.id, name: "Compliance Cohort", description: "", recipientIds: ["r1", "r2", "r3"], childGroupIds: [], createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() },
    ],
  });
  return { org, admin, tpl };
}

describe("AV-76 scheduled & recurring issuance", () => {
  beforeEach(() => {
    sqlCalls.length = 0;
    mockBilling = null;
    mockSqlHandler = null;
    seedBaseDb();
  });

  it("blocks past dates but allows any future date regardless of plan expiry", () => {
    const now = new Date("2026-12-14T10:00:00Z");
    expect(() => validateFutureSchedule("2026-12-14T09:00", "UTC", now)).toThrow(/future/i);
    const farFuture = validateFutureSchedule("2030-06-15T14:30", "Asia/Kolkata", now);
    expect(farFuture.timeZone).toBe("Asia/Kolkata");
    expect(farFuture.utcIso).toBe("2030-06-15T09:00:00.000Z");
  });

  it("handles DST-aware localDateTimeToUtc and month-end anchorDay recurrence", () => {
    expect(localDateTimeToUtc("2026-03-10T09:00", "America/New_York").toISOString()).toBe("2026-03-10T13:00:00.000Z");
    const feb = nextRecurrenceAt("2026-01-31T09:00:00.000Z", "months", 1, 31, "09:00", "UTC");
    expect(feb.slice(0, 10)).toBe("2026-02-28");
    const mar = nextRecurrenceAt(feb, "months", 1, 31, "09:00", "UTC");
    expect(mar.slice(0, 10)).toBe("2026-03-31");
    expect(addExpiryMonths("2026-01-31", 1)).toBe("2026-02-28");
  });

  it("schedules, reschedules, and cancels a single certificate to draft", async () => {
    const ctx = { user: memDb.users[0], organizationId: "org1", client: null };
    const cert = await scheduleCertificate(ctx, "org1", certInput({ expiresAt: "2029-01-10" }), {
      scheduledFor: "2027-01-10T09:00", timeZone: "UTC", sendEmail: true,
    });

    expect(cert.status).toBe("scheduled");
    expect(cert.scheduledFor).toBe("2027-01-10T09:00:00.000Z");

    const updated = await rescheduleCertificate(ctx, "org1", cert.id, "2027-02-01T10:00", "UTC");
    expect(updated.scheduledFor).toBe("2027-02-01T10:00:00.000Z");

    const canceled = await cancelScheduledCertificate(ctx, "org1", cert.id);
    expect(canceled.status).toBe("draft");
    expect(canceled.scheduledFor).toBeNull();
  });

  it("schedules and cancels a bulk batch to draft", async () => {
    const ctx = { user: memDb.users[0], organizationId: "org1", client: null };
    const job = await startScheduledBulkJob(ctx, "org1", "tpl1", [
      { row: 1, data: certInput({ recipientName: "Alice", recipientEmail: "alice@example.com" }) },
      { row: 2, data: certInput({ recipientName: "Bob", recipientEmail: "bob@example.com" }) },
    ], { scheduledFor: "2027-01-10T09:00", timeZone: "UTC", sendEmail: false });

    expect(job.status).toBe("scheduled");
    expect(memDb.certificates.filter((c) => c.batchId === job.id && c.status === "scheduled")).toHaveLength(2);

    await cancelScheduledBulkJob(ctx, "org1", job.id);
    expect(memDb.jobs.find((j) => j.id === job.id)?.status).toBe("canceled");
    expect(memDb.certificates.filter((c) => c.batchId === job.id && c.status === "draft")).toHaveLength(2);
  });

  it("moves due certificates to draft and notifies admins when plan is expired at run time", async () => {
    seedBaseDb({ planId: "professional" });
    mockBilling = { status: "canceled", provider: "stripe", currentPeriodEnd: "2026-12-01T00:00:00.000Z" };
    const err = await checkPlanActiveAtRun(memDb, memDb.organizations[0], new Date("2026-12-14T10:00:00Z"));
    expect(err).toMatch(/expired/i);

    const ctx = { user: memDb.users[0], organizationId: "org1", client: null };
    const cert = await scheduleCertificate(ctx, "org1", certInput({ title: "Expired Plan Test" }), {
      scheduledFor: "2027-01-01T10:00", timeZone: "UTC", sendEmail: true,
    });

    mockSqlHandler = (text) => {
      if (text.includes("UPDATE certificates SET status = 'draft'")) return { rows: [{ id: cert.id }], rowCount: 1 };
      return { rows: [], rowCount: 0 };
    };

    const res = await runDueScheduledIssuance(new Date("2027-01-02T00:00:00Z"));
    expect(res.issued).toBe(0);
    expect(res.movedToDraft).toBe(1);
    expect(memDb.certificates.find((c) => c.id === cert.id)?.status).toBe("draft");
    expect(memDb.newEmails.some((e) => e.to === "admin@org1.example")).toBe(true);
  });

  it("issues up to remaining monthly quota, moves excess to draft, and notifies admins", async () => {
    seedBaseDb({ planId: "enterprise", customCertificateLimit: 2 });
    const ctx = { user: memDb.users[0], organizationId: "org1", client: null };
    const job = await startScheduledBulkJob(ctx, "org1", "tpl1", [
      { row: 1, data: certInput({ recipientName: "A", recipientEmail: "a@e.com", title: "Q" }) },
      { row: 2, data: certInput({ recipientName: "B", recipientEmail: "b@e.com", title: "Q" }) },
      { row: 3, data: certInput({ recipientName: "C", recipientEmail: "c@e.com", title: "Q" }) },
    ], { scheduledFor: "2027-01-01T10:00", timeZone: "UTC", sendEmail: false });

    mockSqlHandler = (text) => {
      if (text.includes("UPDATE bulk_jobs SET status = 'processing'")) return { rows: [{ id: job.id }], rowCount: 1 };
      return { rows: [], rowCount: 0 };
    };

    const res = await runDueScheduledIssuance(new Date("2027-01-02T00:00:00Z"));
    expect(res.issued).toBe(2);
    expect(res.movedToDraft).toBe(1);
    expect(memDb.certificates.filter((c) => c.batchId === job.id && c.status === "issued")).toHaveLength(2);
    expect(memDb.certificates.filter((c) => c.batchId === job.id && c.status === "draft")).toHaveLength(1);
    expect(memDb.newEmails.some((e) => e.to === "admin@org1.example")).toBe(true);
  });

  it("requests approval on schedule, locks certificate data after approval, allows reschedule, and auto-issues at scheduled time", async () => {
    seedBaseDb({
      planId: "enterprise",
      settings: {
        sendIssueEmail: true, notifyOnRevoke: true, expiryReminders: true, reminderDays: [30, 7], publicRevocationReason: true,
        approval: { mode: "all", templateIds: [] },
      },
    });
    const approver = makeUser("u_approver", "org1", { role: "org_admin", email: "approver@org1.example" });
    memDb.users.push(approver);
    memDb.memberships.push({
      id: "m2", userId: approver.id, organizationId: "org1", role: "org_admin", permissions: [], status: "active",
      createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
    });

    const ctx = { user: memDb.users[0], organizationId: "org1", client: null };
    const cert = await scheduleCertificate(ctx, "org1", certInput({ title: "Approval Test" }), {
      scheduledFor: "2027-01-01T10:00", timeZone: "UTC", sendEmail: true,
    });
    expect(cert.status).toBe("pending_approval");

    const approved = await approveCertificate({ user: approver, organizationId: "org1", client: null }, "org1", cert.id, "Looks good");
    expect(approved.status).toBe("scheduled");

    // Certificate data cannot be edited after approval
    await expect(updateDraft(ctx, "org1", cert.id, certInput({ title: "Tampered Title" }))).rejects.toThrow();

    // Reschedule still works
    const rescheduled = await rescheduleCertificate(ctx, "org1", cert.id, "2027-01-01T11:00", "UTC");
    expect(rescheduled.scheduledFor).toBe("2027-01-01T11:00:00.000Z");

    mockSqlHandler = (text) => {
      if (text.includes("UPDATE certificates SET status = 'draft'")) return { rows: [{ id: cert.id }], rowCount: 1 };
      return { rows: [], rowCount: 0 };
    };

    const res = await runDueScheduledIssuance(new Date("2027-01-02T00:00:00Z"));
    expect(res.issued).toBe(1);
    expect(memDb.certificates.find((c) => c.id === cert.id)?.status).toBe("issued");
  });

  it("skips duplicate execution when item is no longer scheduled inside mutate", async () => {
    const ctx = { user: memDb.users[0], organizationId: "org1", client: null };
    const cert = await scheduleCertificate(ctx, "org1", certInput({ title: "Claim Test" }), {
      scheduledFor: "2027-01-01T10:00", timeZone: "UTC", sendEmail: false,
    });
    // Simulate another worker already claiming & issuing it
    cert.status = "issued";

    const res = await runDueScheduledIssuance(new Date("2027-01-02T00:00:00Z"));
    expect(res.issued).toBe(0);
    expect(memDb.certificates.find((c) => c.id === cert.id)?.status).toBe("issued");
  });

  it("createRecurringSchedule validates org ownership of groupId and templateId", async () => {
    const otherOrg = makeOrg("org2");
    memDb.organizations.push(otherOrg);
    memDb.recipientGroups.push({
      id: "grp_other", organizationId: "org2", name: "Other", description: "", recipientIds: [], childGroupIds: [],
      createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
    });
    memDb.templates.push({ ...makeTemplate("org2"), id: "tpl_other" });

    const ctx = { user: memDb.users[0], organizationId: "org1", client: null };
    await expect(createRecurringSchedule(ctx, "org1", {
      groupId: "grp_other", templateId: "tpl1", title: "T", description: "D", type: "course-completion",
      issuerName: "Admin", sendEmail: false, intervalUnit: "months", intervalCount: 1, firstRunAt: "2028-01-01T09:00", timeZone: "UTC",
    })).rejects.toThrow(/group/i);

    await expect(createRecurringSchedule(ctx, "org1", {
      groupId: "grp1", templateId: "tpl_other", title: "T", description: "D", type: "course-completion",
      issuerName: "Admin", sendEmail: false, intervalUnit: "months", intervalCount: 1, firstRunAt: "2028-01-01T09:00", timeZone: "UTC",
    })).rejects.toThrow(/template/i);

    mockSqlHandler = (text, params) => {
      if (text.includes("INSERT INTO issuance_schedules")) {
        return {
          rows: [{
            id: params[0], organization_id: params[1], group_id: params[2], template_id: params[3],
            title: params[4], description: params[5], type: params[6], issuer_name: params[7], issuer_designation: params[8],
            send_email: params[9], interval_unit: params[10], interval_count: params[11], expiry_months: params[12],
            timezone: params[13], anchor_day: params[14], anchor_time: params[15], next_run_at: params[16],
            last_run_at: null, status: "active", paused_reason: null, created_by: params[17],
            created_at: new Date().toISOString(), updated_at: new Date().toISOString(),
          }],
          rowCount: 1,
        };
      }
      return { rows: [], rowCount: 0 };
    };

    const sch = await createRecurringSchedule(ctx, "org1", {
      groupId: "grp1", templateId: "tpl1", title: "Annual Security", description: "Desc", type: "course-completion",
      issuerName: "Admin", sendEmail: false, intervalUnit: "years", intervalCount: 1, expiryMonths: 12,
      firstRunAt: "2028-01-01T09:00", timeZone: "UTC",
    });
    expect(sch.organizationId).toBe("org1");
    expect(sch.status).toBe("active");
  });

  it("setScheduleStatus blocks changes from canceled and recomputes next_run_at on resume", async () => {
    const ctx = { user: memDb.users[0], organizationId: "org1", client: null };
    const canceledRow = {
      id: "sch1", organization_id: "org1", group_id: "grp1", template_id: "tpl1",
      title: "T", description: "", type: "course-completion", issuer_name: "Admin", issuer_designation: "",
      send_email: false, interval_unit: "months", interval_count: 1, expiry_months: null,
      timezone: "UTC", anchor_day: 1, anchor_time: "09:00", next_run_at: "2025-01-01T09:00:00.000Z",
      last_run_at: null, status: "canceled", paused_reason: null, created_by: "u_admin",
      created_at: "2025-01-01T00:00:00.000Z", updated_at: "2025-01-01T00:00:00.000Z",
    };
    mockSqlHandler = () => ({ rows: [canceledRow], rowCount: 1 });
    await expect(setScheduleStatus(ctx, "org1", "sch1", "active")).rejects.toThrow(/canceled/i);

    const pausedRow = { ...canceledRow, status: "paused" };
    let updatedNextRun: unknown = null;
    mockSqlHandler = (text, params) => {
      if (text.startsWith("SELECT * FROM issuance_schedules")) return { rows: [pausedRow], rowCount: 1 };
      if (text.startsWith("UPDATE issuance_schedules")) {
        updatedNextRun = params[4];
        return { rows: [{ ...pausedRow, status: "active", paused_reason: null, next_run_at: String(params[4]) }], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    };
    const resumed = await setScheduleStatus(ctx, "org1", "sch1", "active");
    expect(resumed.status).toBe("active");
    expect(new Date(String(updatedNextRun)).getTime()).toBeGreaterThan(Date.now());
  });

  it("runs recurring schedule with snapshot, quota pause, ON CONFLICT idempotency, and error recovery", async () => {
    seedBaseDb({ planId: "enterprise", customCertificateLimit: 2 });
    const schRow = {
      id: "sch_rec", organization_id: "org1", group_id: "grp1", template_id: "tpl1",
      title: "Annual Compliance", description: "Desc", type: "course-completion", issuer_name: "Admin", issuer_designation: "",
      send_email: true, interval_unit: "months", interval_count: 1, expiry_months: 12,
      timezone: "UTC", anchor_day: 1, anchor_time: "09:00", next_run_at: "2026-01-01T09:00:00.000Z",
      last_run_at: null, status: "active", paused_reason: null, created_by: "u_admin",
      created_at: "2025-12-01T00:00:00.000Z", updated_at: "2025-12-01T00:00:00.000Z",
    };

    let insertedSnapshot: unknown = null;
    let scheduleUpdateParams: unknown[] = [];
    let allowClaim = true;
    mockSqlHandler = (text, params) => {
      if (text.includes("FROM issuance_schedules WHERE status = 'active'")) return { rows: [schRow], rowCount: 1 };
      if (text.includes("INSERT INTO issuance_schedule_runs")) {
        if (!allowClaim) return { rows: [], rowCount: 0 };
        insertedSnapshot = JSON.parse(String(params[4]));
        return { rows: [{ id: params[0] }], rowCount: 1 };
      }
      if (text.includes("UPDATE issuance_schedules SET last_run_at")) {
        scheduleUpdateParams = params;
        return { rows: [], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    };

    const runNow = new Date("2026-12-14T10:00:00Z");
    const r1 = await runDueScheduledIssuance(runNow);
    expect(r1.schedulesRan).toBe(1);
    expect(r1.issued).toBe(2);
    expect(r1.movedToDraft).toBe(1);
    expect(Array.isArray(insertedSnapshot)).toBe(true);
    expect((insertedSnapshot as unknown[]).length).toBe(3);
    expect(scheduleUpdateParams[3]).toBe("paused");
    // next_run_at skipped ahead past runNow
    expect(new Date(String(scheduleUpdateParams[2])).getTime()).toBeGreaterThan(runNow.getTime());

    // ON CONFLICT DO NOTHING skips duplicate run
    allowClaim = false;
    const r2 = await runDueScheduledIssuance(runNow);
    expect(r2.schedulesRan).toBe(0);
  });

  it("routes recurring runs through approval workflow when org requires approval", async () => {
    seedBaseDb({
      planId: "enterprise",
      settings: {
        sendIssueEmail: true, notifyOnRevoke: true, expiryReminders: true, reminderDays: [30, 7], publicRevocationReason: true,
        approval: { mode: "all", templateIds: [] },
      },
    });
    const schRow = {
      id: "sch_app", organization_id: "org1", group_id: "grp1", template_id: "tpl1",
      title: "Approval Recurring", description: "Desc", type: "course-completion", issuer_name: "Admin", issuer_designation: "",
      send_email: false, interval_unit: "months", interval_count: 1, expiry_months: null,
      timezone: "UTC", anchor_day: 1, anchor_time: "09:00", next_run_at: "2026-01-01T09:00:00.000Z",
      last_run_at: null, status: "active", paused_reason: null, created_by: "u_admin",
      created_at: "2025-12-01T00:00:00.000Z", updated_at: "2025-12-01T00:00:00.000Z",
    };
    mockSqlHandler = (text, params) => {
      if (text.includes("FROM issuance_schedules WHERE status = 'active'")) return { rows: [schRow], rowCount: 1 };
      if (text.includes("INSERT INTO issuance_schedule_runs")) return { rows: [{ id: params[0] }], rowCount: 1 };
      return { rows: [], rowCount: 0 };
    };

    const res = await runDueScheduledIssuance(new Date("2026-12-14T10:00:00Z"));
    expect(res.schedulesRan).toBe(1);
    expect(memDb.certificates.filter((c) => c.scheduleId === "sch_app" && c.status === "pending_approval")).toHaveLength(3);
  });

  it("pauses parent schedule and notifies admins when stale running run is reclaimed", async () => {
    let pausedId: unknown = null;
    mockSqlHandler = (text, params) => {
      if (text.includes("UPDATE issuance_schedule_runs SET status = 'failed'")) {
        return { rows: [{ schedule_id: "sch_stale", organization_id: "org1" }], rowCount: 1 };
      }
      if (text.includes("UPDATE issuance_schedules SET status = 'paused'")) {
        pausedId = params[0];
        return { rows: [], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    };

    await runDueScheduledIssuance(new Date("2026-12-14T10:00:00Z"));
    expect(pausedId).toBe("sch_stale");
    expect(memDb.newEmails.some((e) => e.to === "admin@org1.example")).toBe(true);
  });
});
