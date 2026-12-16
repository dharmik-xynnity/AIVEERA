import { describe, expect, it } from "vitest";
import { runDataChecks } from "@/app/app/bulk/data-checks";

const row = (n: number, input: Record<string, unknown>, valid = true) => ({ row: n, valid, input });

describe("bulk smart data checks", () => {
  it("flags capitals, extra spaces, email typos and future dates", () => {
    const future = new Date(Date.now() + 10 * 864e5).toISOString().slice(0, 10);
    const checks = runDataChecks([
      row(2, { recipientName: "JON SMITH", recipientEmail: "jon@gmial.com" }),
      row(3, { recipientName: "maria  garcia", issuedAt: future }),
    ]);
    const kinds = checks.map((c) => c.kind).sort();
    expect(kinds).toEqual(["capitals", "capitals", "date", "email", "spacing"]);
  });

  it("finds near-duplicate names but not exact duplicates or invalid rows", () => {
    const checks = runDataChecks([
      row(2, { recipientName: "Jon Smith" }),
      row(3, { recipientName: "John Smith" }),
      row(4, { recipientName: "John Smith" }),
      row(5, { recipientName: "Jhon Smith" }, false),
    ]);
    const similar = checks.filter((c) => c.kind === "similar");
    expect(similar.length).toBe(2); // Jon~John (row 3) and Jon~John (row 4); never the invalid row
    expect(similar.every((c) => !c.rows.includes(5))).toBe(true);
  });

  it("stays quiet for clean data", () => {
    expect(runDataChecks([row(2, { recipientName: "Priya Sharma", recipientEmail: "priya@example.com" })])).toEqual([]);
  });
});
