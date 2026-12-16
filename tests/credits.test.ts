import { describe, expect, it } from "vitest";
import { aiAllowance, aiCreditBlock, recordOrgUsage, requestsToday, runCostUsd } from "@/lib/ai/credits";
import { makeAgent, makeDb, makeOrg } from "./fixtures";

const today = () => new Date().toISOString().slice(0, 10);

describe("AI credits", () => {
  it("combines plan credits, extra credits and this month's top-ups", () => {
    const org = makeOrg("a", { planId: "professional", aiExtraCredits: 50 });
    const db = makeDb({ organizations: [org] });
    db.plans.find((p) => p.id === "professional")!.aiCreditsMonthly = 300;
    const nextMonth = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth() + 1, 1)).toISOString();
    db.aiCreditPurchases.push({ id: "p1", organizationId: "a", packId: "starter", packName: "Starter", credits: 100, priceUsd: 5, purchasedBy: null, createdAt: new Date().toISOString(), expiresAt: nextMonth });
    const a = aiAllowance(db, org);
    expect(a.limit).toBe(450);
    expect(a.purchasedCredits).toBe(100);
    expect(a.used).toBe(0);
    expect(a.percent).toBe(0);
  });

  it("treats -1 as unlimited and never blocks", () => {
    const org = makeOrg("e", { planId: "enterprise" });
    const db = makeDb({ organizations: [org], aiAgents: [makeAgent("studio-design-importer", 10)] });
    db.plans.find((p) => p.id === "enterprise")!.aiCreditsMonthly = -1;
    expect(aiAllowance(db, org).limit).toBe(-1);
    expect(aiCreditBlock(db, org, "studio-design-importer")).toBeNull();
  });

  it("blocks a run that would exceed the allowance, but not free agents", () => {
    const org = makeOrg("b", { planId: "free" });
    const db = makeDb({ organizations: [org], aiAgents: [makeAgent("data-analyst", 2), makeAgent("template-tagger", 0)] });
    db.plans.find((p) => p.id === "free")!.aiCreditsMonthly = 3;
    db.aiOrgUsage.push({ day: today(), organizationId: "b", agentKey: "data-analyst", requests: 1, credits: 2, inputTokens: 0, outputTokens: 0, costUsd: 0 });
    expect(aiCreditBlock(db, org, "data-analyst")).toMatch(/used up/);
    expect(aiCreditBlock(db, org, "template-tagger")).toBeNull();
  });

  it("records usage per day and agent, and reports crossing 80% once", () => {
    const org = makeOrg("c", { planId: "professional" });
    const db = makeDb({ organizations: [org] });
    db.plans.find((p) => p.id === "professional")!.aiCreditsMonthly = 10;
    const run = { agentKey: "studio-designer", credits: 5, inputTokens: 100, outputTokens: 50, costUsd: 0.01 };
    expect(recordOrgUsage(db, org, run)).toBe(false); // 0 → 5 (50%)
    expect(recordOrgUsage(db, org, { ...run, credits: 3 })).toBe(true); // 5 → 8 (80%)
    expect(recordOrgUsage(db, org, { ...run, credits: 1 })).toBe(false); // already past 80%
    expect(db.aiOrgUsage).toHaveLength(1);
    expect(db.aiOrgUsage[0]).toMatchObject({ requests: 3, credits: 9, inputTokens: 300 });
    expect(requestsToday(db, "c")).toBe(3);
  });

  it("prices prompt-cache reads at 10% and writes at 125% of input", () => {
    const db = makeDb({ aiModelPrices: [{ model: "claude-opus-5-5", inputPerMtok: 4, outputPerMtok: 20, updatedAt: "" }] });
    expect(runCostUsd(db, "claude-opus-5-5", 1_000_000, 0)).toBeCloseTo(4);
    expect(runCostUsd(db, "claude-opus-5-5", 0, 0, 1_000_000)).toBeCloseTo(0.4);
    expect(runCostUsd(db, "claude-opus-5-5", 0, 0, 0, 1_000_000)).toBeCloseTo(5);
    expect(runCostUsd(db, "claude-opus-5-5-20270101", 0, 1_000_000)).toBeCloseTo(20); // dated variant uses the base price
    expect(runCostUsd(db, "unknown-model", 1000, 1000)).toBeNull();
  });
});
