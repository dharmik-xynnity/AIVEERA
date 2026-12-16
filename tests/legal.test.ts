import { beforeEach, describe, expect, it, vi } from "vitest";

const mockSqlQuery = vi.fn();

vi.mock("@/lib/db/postgres", () => ({
  sqlQuery: (...args: unknown[]) => mockSqlQuery(...args),
  sqlTransaction: vi.fn(),
}));

import { acceptTerms, legalDraftSchema, pendingTermsFor } from "@/lib/services/legal";
import { parseLegalMarkdown } from "@/components/LegalContent";

const row = (over: Record<string, unknown> = {}) => ({
  id: "lgl_2", kind: "terms", version: "2.0", title: "Terms & Conditions", content: "# Terms", change_summary: "New AI section",
  status: "published", requires_acceptance: true, published_at: "2026-12-01T00:00:00Z", published_by: null, created_by: null,
  created_at: "2026-11-30T00:00:00Z", updated_at: "2026-12-01T00:00:00Z", ...over,
});

describe("legal documents", () => {
  beforeEach(() => mockSqlQuery.mockReset());

  it("validates drafts", () => {
    expect(legalDraftSchema.safeParse({ kind: "terms", version: "2.0", title: "Terms", content: "These are the terms of service." }).success).toBe(true);
    expect(legalDraftSchema.safeParse({ kind: "terms", version: "<b>", title: "Terms", content: "These are the terms of service." }).success).toBe(false);
    expect(legalDraftSchema.safeParse({ kind: "cookies", version: "1", title: "Terms", content: "These are the terms of service." }).success).toBe(false);
    expect(legalDraftSchema.safeParse({ kind: "terms", version: "1", title: "Terms", content: "short" }).success).toBe(false);
  });

  it("asks nothing when no version requires acceptance", async () => {
    mockSqlQuery.mockResolvedValueOnce({ rows: [{ required_at: null, accepted: false, accepted_any: false }] });
    expect(await pendingTermsFor("usr_1")).toBeNull();
  });

  it("asks nothing when the user accepted the required version or a later one", async () => {
    mockSqlQuery.mockResolvedValueOnce({ rows: [{ required_at: new Date(), accepted: true, accepted_any: true }] });
    expect(await pendingTermsFor("usr_1")).toBeNull();
  });

  it("shows the current version, as an update when an earlier one was accepted", async () => {
    mockSqlQuery.mockResolvedValueOnce({ rows: [{ required_at: new Date(), accepted: false, accepted_any: true }] }).mockResolvedValueOnce({ rows: [row()] });
    const pending = await pendingTermsFor("usr_1");
    expect(pending?.document.version).toBe("2.0");
    expect(pending?.isUpdate).toBe(true);
  });

  it("treats missing tables (before the migration) as nothing to accept", async () => {
    mockSqlQuery.mockRejectedValueOnce(Object.assign(new Error("relation does not exist"), { code: "42P01" }));
    expect(await pendingTermsFor("usr_1")).toBeNull();
  });

  it("accepts only the current version", async () => {
    mockSqlQuery.mockResolvedValueOnce({ rows: [row()] });
    expect(await acceptTerms("usr_1", "lgl_1", "prompt", null)).toBe(false);
    expect(mockSqlQuery).toHaveBeenCalledTimes(1);

    mockSqlQuery.mockResolvedValueOnce({ rows: [row()] }).mockResolvedValueOnce({ rows: [], rowCount: 1 });
    expect(await acceptTerms("usr_1", "lgl_2", "prompt", { ip: "203.0.113.9", ipAnonymized: "", userAgent: "UA", country: "", device: "desktop" })).toBe(true);
    const [sql, params] = mockSqlQuery.mock.calls[2]!;
    expect(sql).toMatch(/ON CONFLICT \(user_id, document_id\) DO NOTHING/);
    expect(params.slice(1)).toEqual(["usr_1", "lgl_2", "prompt", "203.0.113.9", "UA"]);
  });
});

describe("legal markdown", () => {
  it("parses headings, paragraphs and lists", () => {
    const blocks = parseLegalMarkdown("# Terms\n\nFirst line\nsame paragraph.\n\n## 1. Accounts\n- one\n- two\n1. first\n2. second\nAfter");
    expect(blocks).toEqual([
      { type: "h", level: 1, text: "Terms" },
      { type: "p", text: "First line same paragraph." },
      { type: "h", level: 2, text: "1. Accounts" },
      { type: "ul", items: ["one", "two"] },
      { type: "ol", items: ["first", "second"] },
      { type: "p", text: "After" },
    ]);
  });
});
