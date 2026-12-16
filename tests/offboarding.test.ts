import { describe, expect, it } from "vitest";
import { deleteOrganization, exportOrganization } from "@/lib/services/offboarding";
import { makeCertificate, makeDb, makeOrg, makeUser } from "./fixtures";

function setup() {
  const db = makeDb({
    organizations: [makeOrg("a"), makeOrg("b")],
    users: [
      makeUser("ua", "a", { mfaSecret: "SECRET" }),
      makeUser("shared", "a"),
      makeUser("ub", "b"),
      makeUser("admin", null),
    ],
    certificates: [makeCertificate("c1", "a", "CERT-2026-AAAAAAAA"), makeCertificate("c2", "b", "CERT-2026-BBBBBBBB")],
  });
  db.memberships = [
    { id: "m1", userId: "shared", organizationId: "a", role: "staff", status: "active", permissions: [], createdAt: "", updatedAt: "" },
    { id: "m2", userId: "shared", organizationId: "b", role: "staff", status: "active", permissions: [], createdAt: "", updatedAt: "" },
  ];
  return db;
}

const actor = { user: { id: "admin", name: "Admin" }, organizationId: null, client: null };

describe("organization offboarding", () => {
  it("exports the organization's data without secrets", () => {
    const data = exportOrganization(setup(), "a");
    expect(data.organization.id).toBe("a");
    expect(data.certificates.map((c) => c.id)).toEqual(["c1"]);
    expect(data.users.map((u) => u.id).sort()).toEqual(["shared", "ua"]);
    expect(JSON.stringify(data)).not.toContain("SECRET");
  });

  it("soft-deletes the organization, retires its certificate numbers and keeps its history linked", () => {
    const db = setup();
    const summary = deleteOrganization(db, "a", actor);
    expect(db.organizations.map((o) => o.id)).toEqual(["b"]);
    expect(db.certificates.map((c) => c.id)).toEqual(["c2"]);
    expect(db.retiredNumbers).toContain("CERT-2026-AAAAAAAA");
    expect(summary).toMatchObject({ certificates: 1, usersDeleted: 1, usersKept: 1 });
    // a member of another organization is kept and moved there; the org-only user is removed
    expect(db.users.find((u) => u.id === "shared")?.organizationId).toBe("b");
    expect(db.users.some((u) => u.id === "ua")).toBe(false);
    expect(db.users.some((u) => u.id === "admin")).toBe(true);
    expect(db.memberships.every((m) => m.organizationId !== "a")).toBe(true);
    // soft delete: nothing is removed or anonymized with SQL; only the sign-in domains are released
    expect(db.sql.some((q) => /^\s*DELETE\b/i.test(q.text))).toBe(false);
    expect(db.sql.some((q) => /UPDATE (audit|verification)_logs/.test(q.text))).toBe(false);
    expect(db.newAuditLogs.some((l) => l.action === "organization.deleted")).toBe(true);
  });
});
