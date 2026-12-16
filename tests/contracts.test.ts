import { beforeEach, describe, expect, it, vi } from "vitest";
import { makeDb, makeOrg } from "./fixtures";
import { aiAllowance } from "@/lib/ai/credits";
import { effectiveCertificateLimit, effectiveStaffLimit, remainingQuota } from "@/lib/services/plans";

const mockSqlQuery = vi.fn();
const mockMutate = vi.fn();
const mockGetDb = vi.fn();

vi.mock("@/lib/db/postgres", () => ({
  sqlQuery: (...args: unknown[]) => mockSqlQuery(...args),
}));

vi.mock("@/lib/db/store", () => ({
  getDb: () => mockGetDb(),
  mutate: (fn: (db: ReturnType<typeof makeDb>) => unknown) => mockMutate(fn),
}));

import { contractSchema, endExpiredContracts, recordManualEnterprisePayment, saveEnterpriseContract, sendContractReminders } from "@/lib/services/contracts";

describe("enterprise contracts and custom limits (AV-49)", () => {
  beforeEach(() => {
    mockSqlQuery.mockReset();
    mockMutate.mockReset();
    mockGetDb.mockReset();
  });

  it("validates contract dates and optional custom limits", () => {
    const valid = contractSchema.safeParse({
      startDate: "2026-01-01",
      endDate: "2026-12-31",
      agreedPriceUsd: "2400",
      billingCycle: "yearly",
      endAction: "renewal",
      fallbackPlanId: "free",
      notes: "PO #123",
      customCertificateLimit: "5000",
      customStaffLimit: "",
      customAiCreditsMonthly: "-1",
    });
    expect(valid.success).toBe(true);
    expect(valid.data?.customCertificateLimit).toBe(5000);
    expect(valid.data?.customStaffLimit).toBeNull();
    expect(valid.data?.customAiCreditsMonthly).toBe(-1);

    const badDates = contractSchema.safeParse({
      startDate: "2026-12-31",
      endDate: "2026-01-01",
      agreedPriceUsd: 100,
      billingCycle: "monthly",
      endAction: "downgrade",
      fallbackPlanId: "free",
      customCertificateLimit: null,
      customStaffLimit: null,
      customAiCreditsMonthly: null,
    });
    expect(badDates.success).toBe(false);
  });

  it("applies per-organization limit overrides over plan defaults", () => {
    const db = makeDb({ organizations: [makeOrg("org_1")] });
    db.plans.push({
      id: "enterprise",
      status: "active",
      sortOrder: 300,
      listed: true,
      name: "Enterprise",
      description: "Custom",
      priceMonthly: null,
      priceYearly: null,
      certificateLimit: -1,
      staffLimit: -1,
      aiCreditsMonthly: -1,
      features: ["bulk"],
      highlight: false,
    });
    const org = { ...db.organizations[0]!, planId: "enterprise" as const };
    expect(effectiveCertificateLimit(db, org)).toBe(-1);
    expect(effectiveStaffLimit(db, org)).toBe(-1);
    expect(remainingQuota(db, org)).toBe(Infinity);
    expect(aiAllowance(db, org).limit).toBe(-1);

    org.customCertificateLimit = 500;
    org.customStaffLimit = 12;
    org.customAiCreditsMonthly = 1500;
    expect(effectiveCertificateLimit(db, org)).toBe(500);
    expect(effectiveStaffLimit(db, org)).toBe(12);
    expect(remainingQuota(db, org)).toBe(500);
    expect(aiAllowance(db, org).limit).toBe(1500);

    // moving off Enterprise must stop applying Enterprise custom limits
    const moved = { ...org, planId: "free" as const };
    expect(effectiveCertificateLimit(db, moved)).toBe(db.plans.find((p) => p.id === "free")!.certificateLimit);
    expect(effectiveStaffLimit(db, moved)).toBe(db.plans.find((p) => p.id === "free")!.staffLimit);
    expect(aiAllowance(db, moved).limit).toBe(db.plans.find((p) => p.id === "free")!.aiCreditsMonthly);
  });

  it("saves an enterprise contract, updates org limits, and records audit", async () => {
    const db = makeDb({ organizations: [makeOrg("org_1")] });
    mockSqlQuery.mockResolvedValue({ rows: [] });
    mockMutate.mockImplementation(async (fn) => fn(db));

    const ctx = { user: { id: "usr_admin", name: "Admin", email: "admin@aiveera.io" }, client: { ipAnonymized: "", userAgent: "" }, organizationId: null };
    const contract = await saveEnterpriseContract(
      db.organizations[0]!.id,
      {
        startDate: "2026-01-01",
        endDate: "2027-01-01",
        agreedPriceUsd: 3600,
        billingCycle: "yearly",
        endAction: "downgrade",
        fallbackPlanId: "free",
        notes: "Annual enterprise deal",
        customCertificateLimit: 10000,
        customStaffLimit: 25,
        customAiCreditsMonthly: 2000,
      },
      ctx,
      "usr_admin",
    );

    expect(contract.status).toBe("active");
    expect(db.organizations[0]!.planId).toBe("enterprise");
    expect(db.organizations[0]!.customCertificateLimit).toBe(10000);
    expect(db.organizations[0]!.customStaffLimit).toBe(25);
    expect(db.organizations[0]!.customAiCreditsMonthly).toBe(2000);
    expect(db.sql[0]!.text).toContain("INSERT INTO enterprise_contracts");
    expect(db.newAuditLogs.some((a) => a.action === "organization.contract_saved")).toBe(true);
  });

  it("sends reminders before contract end and handles downgrade or renewal on expiry", async () => {
    const db = makeDb({ organizations: [makeOrg("org_1")] });
    db.organizations[0]!.planId = "enterprise";
    db.organizations[0]!.customCertificateLimit = 500;
    db.emailTemplates.push(
      {
        key: "enterprise_contract_reminder",
        name: "Reminder",
        description: "",
        subject: "Ends {{endDate}}",
        body: "{{organizationName}} ends {{endDate}}",
        variables: ["organizationName", "endDate"],
        updatedAt: "",
      },
      {
        key: "enterprise_contract_ended",
        name: "Ended",
        description: "",
        subject: "Ended {{endDate}}",
        body: "{{outcomeMessage}}",
        variables: ["outcomeMessage", "endDate"],
        updatedAt: "",
      },
    );
    mockGetDb.mockResolvedValue(db);
    mockMutate.mockImplementation(async (fn) => fn(db));

    mockSqlQuery.mockResolvedValueOnce({
      rows: [{
        id: "ctr_1",
        organization_id: db.organizations[0]!.id,
        start_date: "2025-12-01",
        end_date: "2026-12-20",
        agreed_price_usd: 1200,
        billing_cycle: "yearly",
        end_action: "renewal",
        fallback_plan_id: "free",
        status: "active",
        notes: "",
        reminded_at: null,
        created_by: "usr_admin",
        created_at: "2025-12-01T00:00:00Z",
        updated_at: "2025-12-01T00:00:00Z",
      }],
    });
    const reminded = await sendContractReminders(new Date("2026-12-10T00:00:00Z"));
    expect(reminded).toBe(1);
    expect(db.newEmails.some((e) => e.template === "enterprise_contract_reminder")).toBe(true);

    mockSqlQuery.mockResolvedValueOnce({
      rows: [{
        id: "ctr_2",
        organization_id: db.organizations[0]!.id,
        start_date: "2025-01-01",
        end_date: "2026-12-01",
        agreed_price_usd: 1200,
        billing_cycle: "yearly",
        end_action: "downgrade",
        fallback_plan_id: "free",
        status: "active",
        notes: "",
        reminded_at: null,
        created_by: "usr_admin",
        created_at: "2025-01-01T00:00:00Z",
        updated_at: "2025-01-01T00:00:00Z",
      }],
    });
    const ended = await endExpiredContracts(new Date("2026-12-10T00:00:00Z"));
    expect(ended).toBe(1);
    expect(db.organizations[0]!.planId).toBe("free");
    expect(db.organizations[0]!.customCertificateLimit).toBeNull();
    expect(db.newAuditLogs.some((a) => a.action === "organization.contract_ended")).toBe(true);
  });

  it("rejects duplicate manual payment references", async () => {
    mockSqlQuery.mockResolvedValueOnce({ rows: [{ id: "tx_existing" }] });
    const ctx = { user: { id: "usr_admin", name: "Admin", email: "admin@aiveera.io" }, client: { ipAnonymized: "", userAgent: "" }, organizationId: null };
    await expect(
      recordManualEnterprisePayment("org_1", { amountUsd: 500, paymentRef: "WIRE-001", description: "Renewal" }, ctx, "usr_admin"),
    ).rejects.toThrow("A transaction with that payment reference already exists.");
  });

  it("skips contract end if organization already moved off Enterprise or is missing", async () => {
    const db = makeDb({ organizations: [makeOrg("org_1", { planId: "professional" })] });
    mockMutate.mockImplementation(async (fn) => fn(db));
    mockSqlQuery.mockResolvedValueOnce({
      rows: [
        {
          id: "ctr_moved",
          organization_id: "org_1",
          start_date: "2025-01-01",
          end_date: "2026-12-01",
          agreed_price_usd: 1200,
          billing_cycle: "yearly",
          end_action: "downgrade",
          fallback_plan_id: "free",
          status: "active",
          notes: "",
          reminded_at: null,
          created_by: "usr_admin",
          created_at: "2025-01-01T00:00:00Z",
          updated_at: "2025-01-01T00:00:00Z",
        },
        {
          id: "ctr_gone",
          organization_id: "org_missing",
          start_date: "2025-01-01",
          end_date: "2026-12-01",
          agreed_price_usd: 1200,
          billing_cycle: "yearly",
          end_action: "downgrade",
          fallback_plan_id: "free",
          status: "active",
          notes: "",
          reminded_at: null,
          created_by: "usr_admin",
          created_at: "2025-01-01T00:00:00Z",
          updated_at: "2025-01-01T00:00:00Z",
        },
      ],
    });
    const ended = await endExpiredContracts(new Date("2026-12-10T00:00:00Z"));
    expect(ended).toBe(0);
    expect(db.organizations[0]!.planId).toBe("professional");
    expect(db.sql).toHaveLength(2);
  });
});
