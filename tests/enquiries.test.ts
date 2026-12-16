import { describe, expect, it, vi, beforeEach } from "vitest";
import { makeDb } from "./fixtures";

const mockSqlQuery = vi.fn();
const mockMutate = vi.fn();

vi.mock("@/lib/db/postgres", () => ({
  sqlQuery: (...args: unknown[]) => mockSqlQuery(...args),
}));

vi.mock("@/lib/db/store", () => ({
  mutate: (fn: (db: ReturnType<typeof makeDb>) => unknown) => mockMutate(fn),
}));

import { createEnquiry, enquirySchema, listEnquiries, listNewEnquiriesSummary, updateEnquiryStatus } from "@/lib/services/enquiries";

describe("enterprise enquiries", () => {
  beforeEach(() => {
    mockSqlQuery.mockReset();
    mockMutate.mockReset();
  });

  it("validates enquiry inputs", () => {
    const ok = enquirySchema.safeParse({
      name: "Jordan Lee",
      workEmail: "jordan@acme.com",
      organizationName: "Acme Corp",
      expectedCertsPerMonth: "2500",
      seats: "15",
      message: "Need custom limits",
    });
    expect(ok.success).toBe(true);
    expect(ok.data?.expectedCertsPerMonth).toBe(2500);
    expect(ok.data?.seats).toBe(15);

    const bad = enquirySchema.safeParse({
      name: "J",
      workEmail: "not-an-email",
      organizationName: "A",
      seats: 0,
    });
    expect(bad.success).toBe(false);
  });

  it("saves the enquiry and queues an email to the configured salesEmail", async () => {
    const db = makeDb();
    db.settings.salesEmail = "enterprise@acme-platform.io";
    db.emailTemplates.push({
      key: "enterprise_enquiry",
      name: "Enterprise sales enquiry",
      description: "",
      subject: "New Enterprise enquiry from {{organizationName}}",
      body: "From {{name}} ({{workEmail}})",
      variables: ["name", "workEmail", "organizationName"],
      updatedAt: "",
    });
    mockMutate.mockImplementation(async (fn) => fn(db));

    const res = await createEnquiry(
      {
        name: "Jordan Lee",
        workEmail: "jordan@acme.com",
        organizationName: "Acme Corp",
        expectedCertsPerMonth: 500,
        seats: 5,
        message: "Hello",
      },
      { organizationId: "org_1", userId: "usr_1" },
    );

    expect(res.status).toBe("new");
    expect(res.organizationId).toBe("org_1");
    expect(db.sql).toHaveLength(1);
    expect(db.sql[0]!.text).toContain("INSERT INTO enterprise_enquiries");
    expect(db.newEmails).toHaveLength(1);
    expect(db.newEmails[0]!.to).toBe("enterprise@acme-platform.io");
  });

  it("returns empty arrays gracefully if migration 022 has not run yet", async () => {
    const missingTable = Object.assign(new Error("relation does not exist"), { code: "42P01" });
    mockSqlQuery.mockRejectedValue(missingTable);

    await expect(listEnquiries()).resolves.toEqual([]);
    await expect(listNewEnquiriesSummary()).resolves.toEqual([]);
  });

  it("updates enquiry status", async () => {
    const db = makeDb();
    mockMutate.mockImplementation(async (fn) => fn(db));

    await updateEnquiryStatus("enq_1", "converted");
    expect(db.sql).toHaveLength(1);
    expect(db.sql[0]!.text).toContain("UPDATE enterprise_enquiries SET status = $2");
    expect(db.sql[0]!.params).toEqual(["enq_1", "converted"]);
  });
});
