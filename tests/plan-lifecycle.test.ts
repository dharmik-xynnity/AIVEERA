import { describe, expect, it } from "vitest";
import { makeDb, makeOrg } from "./fixtures";
import { assignablePlans, getPlan, isSystemPlan, newPlanId, offeredPlans, planChoiceError, planTier, sortPlans } from "@/lib/services/plans";
import { libraryForOrg } from "@/lib/services/template-library";
import type { Plan } from "@/lib/types";

const custom = (over: Partial<Plan>): Plan => ({
  id: "growth", name: "Growth", description: "", priceMonthly: 79, priceYearly: 790, certificateLimit: 2000, staffLimit: 10,
  features: [], highlight: false, aiCreditsMonthly: 0, status: "active", sortOrder: 150, listed: true, ...over,
});

describe("plan lifecycle", () => {
  it("offers active plans in display order, and an organization's own plan even when it is no longer offered", () => {
    const db = makeDb();
    db.plans.find((p) => p.id === "professional")!.status = "inactive";
    db.plans.push(custom({ id: "legacy", name: "Legacy", status: "retired", sortOrder: 50 }), custom({}));
    expect(offeredPlans(db).map((p) => p.id)).toEqual(["free", "growth", "business", "enterprise"]);
    expect(offeredPlans(db, "professional").map((p) => p.id)).toEqual(["free", "professional", "growth", "business", "enterprise"]);
    expect(offeredPlans(db, "legacy").map((p) => p.id)).toContain("legacy");
  });

  it("lets organizations keep and renew a plan that is no longer offered, but nobody else choose it", () => {
    const db = makeDb();
    db.plans.find((p) => p.id === "professional")!.status = "inactive";
    db.plans.push(custom({ id: "legacy", name: "Legacy", status: "retired" }));
    const onProfessional = { ...makeOrg("org_a"), planId: "professional" };
    const onFree = makeOrg("org_b", { planId: "free" });
    expect(planChoiceError(db, onProfessional, "professional")).toBeNull();
    expect(planChoiceError(db, onFree, "professional")).toMatch(/no longer offered/);
    expect(planChoiceError(db, onFree, "legacy")).toMatch(/no longer offered/);
    expect(planChoiceError(db, onFree, "business")).toBeNull();
    expect(planChoiceError(db, onFree, "nope")).toMatch(/no longer available/);
  });

  it("keeps the limits and features of a plan that is no longer offered for its organizations", () => {
    const db = makeDb();
    db.plans.push(custom({ id: "legacy", name: "Legacy", status: "retired", certificateLimit: 777 }));
    expect(getPlan(db, { planId: "legacy" }).certificateLimit).toBe(777);
    // a plan that is gone falls back to Free, never to whatever happens to be first
    expect(getPlan(db, { planId: "deleted-plan" }).id).toBe("free");
  });

  it("hides a plan from customers without taking it away from administrators or its organizations", () => {
    const db = makeDb();
    db.plans.find((p) => p.id === "enterprise")!.listed = false;
    expect(offeredPlans(db).map((p) => p.id)).toEqual(["free", "professional", "business"]);
    expect(offeredPlans(db, "professional").map((p) => p.id)).not.toContain("enterprise");
    // an organization already on Enterprise still sees its plan
    expect(offeredPlans(db, "enterprise").map((p) => p.id)).toContain("enterprise");
    // sales can still move an organization to it
    expect(assignablePlans(db, "free").map((p) => p.id)).toContain("enterprise");
    expect(planChoiceError(db, makeOrg("org_c", { planId: "free" }), "enterprise")).toBeNull();
  });

  it("protects the system plans", () => {
    expect(isSystemPlan("free")).toBe(true);
    expect(isSystemPlan("enterprise")).toBe(true);
    expect(isSystemPlan("professional")).toBe(false);
    expect(isSystemPlan("growth")).toBe(false);
  });

  it("gives added plans the template access of the built-in plan placed at or before them", () => {
    const db = makeDb();
    db.plans.push(custom({ id: "starter", sortOrder: 50 }), custom({ id: "growth", sortOrder: 150 }), custom({ id: "scale", sortOrder: 250 }));
    expect(planTier(db, "free")).toBe(0);
    expect(planTier(db, "starter")).toBe(0);
    expect(planTier(db, "growth")).toBe(1);
    expect(planTier(db, "scale")).toBe(2);
    expect(planTier(db, "business")).toBe(2);
    db.platformTemplates = [{ id: "t1", name: "Pro design", description: "", category: "c", type: "t", status: "published", minPlan: "professional", featured: false, sortOrder: 1, canvas: {} as never, builtinKey: null, version: 1, createdBy: null, createdAt: "", updatedAt: "", publishedAt: null }];
    expect(libraryForOrg(db, { planId: "starter" })[0]!.locked).toBe(true);
    expect(libraryForOrg(db, { planId: "growth" })[0]!.locked).toBe(false);
  });

  it("derives unique ids for new plans", () => {
    expect(newPlanId("Growth Plus", [])).toBe("growth-plus");
    expect(newPlanId("Growth", ["growth", "growth-2"])).toBe("growth-3");
    expect(newPlanId("  Éco!! ", [])).toBe("eco");
    expect(newPlanId("!!!", [])).toBe("plan");
    expect(newPlanId("x".repeat(80), []).length).toBeLessThanOrEqual(32);
  });

  it("sorts by display order", () => {
    expect(sortPlans([{ id: "b", sortOrder: 2 }, { id: "a", sortOrder: 2 }, { id: "c", sortOrder: 1 }]).map((p) => p.id)).toEqual(["c", "a", "b"]);
  });
});
