import { beforeEach, describe, expect, it, vi } from "vitest";
import { SOFT_DELETE_PURGE_ORDER } from "@/lib/services/retention";

const mockQueries: { text: string; params: unknown[] }[] = [];
let queryResponder: (text: string, params: unknown[]) => { rows: Record<string, unknown>[]; rowCount: number };
const mockMutateAudits: Record<string, unknown>[] = [];
let mockAssertSuperAdmin: () => Promise<{ user: { id: string; name: string; role: string; organizationId: null }; org: null }>;

vi.mock("@/lib/db/postgres", () => ({
  sqlQuery: vi.fn(async (text: string, params: unknown[] = []) => {
    mockQueries.push({ text, params });
    return queryResponder(text, params);
  }),
  sqlTransaction: vi.fn(async (fn: (q: (text: string, params?: unknown[]) => Promise<unknown>) => Promise<unknown>) =>
    fn(async (text: string, params: unknown[] = []) => {
      mockQueries.push({ text, params });
      return queryResponder(text, params);
    }),
  ),
}));

vi.mock("@/lib/db/store", () => ({
  invalidateDb: vi.fn(),
  getDb: vi.fn(async () => ({
    settings: {
      retentionAuditDays: 0,
      retentionVerificationDays: 0,
      retentionEmailDays: 0,
      retentionWebhookDays: 0,
      retentionDeletedDays: 90,
      retentionArchive: false,
    },
  })),
  mutate: vi.fn(async (fn: (d: { newAuditLogs: Record<string, unknown>[] }) => unknown) => {
    const fakeDb = { newAuditLogs: mockMutateAudits };
    return fn(fakeDb);
  }),
}));

vi.mock("@/lib/services/monitoring", () => ({
  purgeResolvedErrors: vi.fn(async () => 0),
}));

vi.mock("@/lib/auth/session", () => ({
  assertSuperAdmin: vi.fn(async () => mockAssertSuperAdmin()),
}));

vi.mock("next/cache", () => ({
  revalidatePath: vi.fn(),
}));

import { eraseDeletedOrganization, restoreDeletedItem, RestoreError } from "@/lib/services/deleted-items";
import { runRetention } from "@/lib/services/retention";
import { eraseDeletedOrganizationAction, restoreDeletedItemAction } from "@/app/admin/deleted/actions";

const actor = { user: { id: "usr_admin", name: "Admin" }, organizationId: null, client: null };

beforeEach(() => {
  mockQueries.length = 0;
  mockMutateAudits.length = 0;
  mockAssertSuperAdmin = async () => ({ user: { id: "usr_admin", name: "Admin", role: "super_admin", organizationId: null }, org: null });
  queryResponder = () => ({ rows: [], rowCount: 0 });
});

describe("AV-60 & AV-44: deleted items, restore, purge, and GDPR erasure", () => {
  it("orders soft-delete purge with children before parents (FK dependency-safe)", () => {
    const idx = (t: string) => SOFT_DELETE_PURGE_ORDER.findIndex((x) => x.table === t);
    expect(idx("recipient_group_members")).toBeLessThan(idx("recipients"));
    expect(idx("recipient_group_members")).toBeLessThan(idx("recipient_groups"));
    expect(idx("certificates")).toBeLessThan(idx("recipients"));
    expect(idx("certificates")).toBeLessThan(idx("certificate_templates"));
    expect(idx("users")).toBeLessThan(idx("organizations"));
    expect(idx("organizations")).toBeLessThan(idx("plans"));
  });

  it("blocks restoring an organization when a live org already uses its slug", async () => {
    queryResponder = (text) => {
      if (text.includes("FROM organizations WHERE id = $1 AND deleted_at IS NOT NULL")) {
        return { rows: [{ id: "org_1", slug: "acme", org_code: "ORG-1", custom_domain: null, deleted_at: "2026-01-01T00:00:00.000Z" }], rowCount: 1 };
      }
      if (text.includes("FROM organizations WHERE slug = $1 AND deleted_at IS NULL")) {
        return { rows: [{ "?column?": 1 }], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    };
    await expect(restoreDeletedItem("organizations", "org_1", actor)).rejects.toThrow(RestoreError);
    expect(mockMutateAudits).toHaveLength(0);
  });

  it("restores matching-timestamp dependents only and writes an audit log entry", async () => {
    const deletedAt = "2026-01-01T00:00:00.000Z";
    queryResponder = (text) => {
      if (text.includes("FROM organizations WHERE id = $1 AND deleted_at IS NOT NULL")) {
        return { rows: [{ id: "org_1", slug: "acme", org_code: "ORG-1", custom_domain: null, deleted_at: deletedAt }], rowCount: 1 };
      }
      if (text.startsWith("UPDATE recipients SET deleted_at = NULL")) {
        return { rows: [], rowCount: 2 };
      }
      return { rows: [], rowCount: 0 };
    };
    const res = await restoreDeletedItem("organizations", "org_1", actor);
    expect(res.restoredDependents).toBe(2);
    expect(mockQueries.some((q) => q.text.includes("WHERE organization_id = $1 AND deleted_at = $2") && q.params[1] === deletedAt)).toBe(true);
    expect(mockMutateAudits.some((a) => a.action === "system.record_restored")).toBe(true);
  });

  it("refuses GDPR erasure if organization is not soft-deleted first", async () => {
    queryResponder = (text) => {
      if (text.includes("FROM organizations WHERE id = $1")) {
        return { rows: [{ id: "org_1", name: "Acme", org_code: "ORG-1", deleted_at: null }], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    };
    await expect(eraseDeletedOrganization("org_1", actor)).rejects.toThrow(/soft-deleted/i);
  });

  it("erases soft-deleted organization in FK order, anonymizes logs, and records erasure audit", async () => {
    queryResponder = (text) => {
      if (text.includes("FROM organizations WHERE id = $1")) {
        return { rows: [{ id: "org_1", name: "Acme", org_code: "ORG-1", deleted_at: "2026-01-01T00:00:00.000Z" }], rowCount: 1 };
      }
      if (text.startsWith("SELECT id FROM certificates")) {
        return { rows: [{ id: "crt_1" }], rowCount: 1 };
      }
      if (text.startsWith("SELECT u.id AS user_id, u.email FROM users")) {
        return { rows: [{ user_id: "usr_1", email: "alice@acme.com" }], rowCount: 1 };
      }
      return { rows: [], rowCount: 1 };
    };
    const res = await eraseDeletedOrganization("org_1", actor);
    expect(res.orgName).toBe("Acme");
    expect(mockQueries.some((q) => q.text.startsWith("UPDATE verification_logs SET organization_id = NULL"))).toBe(true);
    expect(mockQueries.some((q) => q.text.startsWith("UPDATE audit_logs SET organization_id = NULL") && q.text.includes("metadata = '{}'::jsonb") && q.text.includes("entity_id = NULL"))).toBe(true);
    expect(mockQueries.some((q) => q.text.startsWith("DELETE FROM error_events") && String(q.params[0]).includes("\\y") && Array.isArray(q.params[1]) && q.params[1].includes("%alice@acme.com%"))).toBe(true);
    const updCertIdx = mockQueries.findIndex((q) => q.text.startsWith("UPDATE certificates SET is_deleted = true"));
    const updOrgIdx = mockQueries.findIndex((q) => q.text.startsWith("UPDATE organizations SET is_deleted = true"));
    expect(updCertIdx).toBeGreaterThan(-1);
    expect(updOrgIdx).toBeGreaterThan(updCertIdx);
    expect(mockMutateAudits.some((a) => a.action === "organization.erased")).toBe(true);
  });

  it("preserves microsecond deleted_at text when restoring dependents and keeps auth_tokens deleted", async () => {
    const micro = "2026-12-09 04:06:20.918923+05:30";
    queryResponder = (text) => {
      if (text.includes("FROM organizations WHERE id = $1 AND deleted_at IS NOT NULL")) {
        return { rows: [{ id: "org_1", slug: "acme", org_code: "ORG-1", custom_domain: null, deleted_at: new Date("2026-12-09T04:06:20.918Z"), _deleted_at_text: micro }], rowCount: 1 };
      }
      if (text.includes("FROM users WHERE id = $1 AND deleted_at IS NOT NULL")) {
        return { rows: [{ id: "usr_1", email: "a@acme.com", organization_id: "org_1", deleted_at: new Date("2026-12-09T04:06:20.918Z"), _deleted_at_text: micro }], rowCount: 1 };
      }
      if (text.includes("FROM organizations WHERE id = $1 AND deleted_at IS NULL")) {
        return { rows: [{ "?column?": 1 }], rowCount: 1 };
      }
      if (text.startsWith("UPDATE users SET deleted_at = NULL WHERE organization_id")) {
        return { rows: [], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    };
    const orgRes = await restoreDeletedItem("organizations", "org_1", actor);
    expect(orgRes.restoredDependents).toBe(1);
    expect(mockQueries.some((q) => q.text.includes("UPDATE users SET deleted_at = NULL WHERE organization_id") && q.params[1] === micro)).toBe(true);

    mockQueries.length = 0;
    await restoreDeletedItem("users", "usr_1", actor);
    expect(mockQueries.some((q) => q.text.includes("auth_tokens"))).toBe(false);
  });

  it("marks is_deleted = true during retention purge and isolates per-table failures", async () => {
    let purged = false;
    queryResponder = (text) => {
      if (text.includes("FROM fraud_reports WHERE deleted_at IS NOT NULL")) {
        throw new Error("simulated table error");
      }
      if (!purged && text.includes("FROM recipients WHERE deleted_at IS NOT NULL")) {
        return { rows: [{ _ctid: "(0,1)", id: "rcp_1" }], rowCount: 1 };
      }
      if (text.startsWith("UPDATE recipients SET is_deleted = true")) {
        purged = true;
        return { rows: [], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    };
    const res = await runRetention(actor);
    expect(res.removed.deleted_records).toBeGreaterThanOrEqual(1);
    expect(res.errors?.fraud_reports).toMatch(/simulated table error/);
    expect(mockQueries.some((q) => q.text.startsWith("UPDATE recipients SET is_deleted = true"))).toBe(true);
    const audit = mockMutateAudits.find((a) => a.action === "system.retention_run") as { metadata?: { errors?: Record<string, string> } } | undefined;
    expect(audit?.metadata?.errors?.fraud_reports).toMatch(/simulated table error/);
  });

  it("hides a deleted organization even when it has non-restorable certificates", async () => {
    let orgPurged = false;
    queryResponder = (text) => {
      if (!orgPurged && text.includes("FROM organizations WHERE deleted_at IS NOT NULL") && text.includes("deleted_at IS NOT NULL AND c.is_deleted = false")) {
        return { rows: [{ _ctid: "(0,2)" }], rowCount: 1 };
      }
      if (text.startsWith("UPDATE organizations SET is_deleted = true")) {
        orgPurged = true;
        return { rows: [], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    };
    const res = await runRetention(actor);
    expect(res.removed.deleted_records).toBeGreaterThanOrEqual(1);
    expect(mockQueries.some((q) => q.text.startsWith("UPDATE organizations SET is_deleted = true"))).toBe(true);
  });

  it("verifies organization name on the server when erasing", async () => {
    queryResponder = (text) => {
      if (text.includes("FROM organizations WHERE id = $1")) {
        return { rows: [{ id: "org_1", name: "Acme", org_code: "ORG-1", deleted_at: "2026-01-01T00:00:00.000Z" }], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    };
    const res = await eraseDeletedOrganizationAction("org_1", "Wrong Name");
    expect(res?.error).toMatch(/did not match/i);
  });

  it("enforces super_admin authorization on restore action", async () => {
    mockAssertSuperAdmin = async () => {
      throw new Error("Platform administrator required.");
    };
    await expect(restoreDeletedItemAction("recipients", "rcp_1")).rejects.toThrow(/administrator/i);
  });
});
