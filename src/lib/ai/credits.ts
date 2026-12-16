import type { AuditLog, Database, Organization } from "@/lib/types";
import { AI_FEATURES } from "./features";

/**
 * AI credits and cost.
 *  - Plans include a monthly allowance of credits (plans.ai_credits_monthly, -1 = unlimited);
 *    platform administrators can add extra monthly credits per organization.
 *  - Each agent costs credits per run (ai_agents.credit_cost), recorded in the run's audit entry.
 *  - Model prices (ai_model_prices) turn recorded tokens into USD for the cost dashboard.
 */

/** Start of the current calendar month (UTC) — allowances reset on the 1st. */
export function monthStart(now = new Date()) {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
}

export function nextMonthStart(now = new Date()) {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
}

export function creditCost(db: Database, agentKey: string) {
  return db.aiAgents.find((a) => a.key === agentKey)?.creditCost ?? 0;
}

export interface AiAllowance {
  /** monthly credits from the plan + extra monthly credits + top-ups bought this month; -1 = unlimited */
  limit: number;
  planCredits: number;
  extraCredits: number;
  /** credits from packs bought this month (valid until the month ends) */
  purchasedCredits: number;
  used: number;
  /** null when unlimited */
  remaining: number | null;
  /** 0–100, null when unlimited */
  percent: number | null;
  resetsAt: string;
}

const todayUtc = () => new Date().toISOString().slice(0, 10);
const monthPrefix = () => monthStart().toISOString().slice(0, 7);

/** Credits used this calendar month, from the usage table (no audit-log scan). */
export function creditsUsedThisMonth(db: Database, orgId: string) {
  const prefix = monthPrefix();
  return db.aiOrgUsage.reduce((sum, u) => (u.organizationId === orgId && u.day.startsWith(prefix) ? sum + u.credits : sum), 0);
}

/** AI requests today (UTC), for the per-day safety limit. */
export function requestsToday(db: Database, orgId: string) {
  const day = todayUtc();
  return db.aiOrgUsage.reduce((sum, u) => (u.organizationId === orgId && u.day === day ? sum + u.requests : sum), 0);
}

export function purchasedCreditsThisMonth(db: Database, orgId: string) {
  const now = new Date().toISOString();
  const start = monthStart().toISOString();
  return db.aiCreditPurchases.reduce((sum, p) => (p.organizationId === orgId && p.createdAt >= start && p.expiresAt > now ? sum + p.credits : sum), 0);
}

export function aiAllowance(db: Database, org: Pick<Organization, "id" | "planId" | "aiExtraCredits" | "customAiCreditsMonthly">): AiAllowance {
  const plan = db.plans.find((p) => p.id === org.planId);
  const planCredits = org.planId === "enterprise" && org.customAiCreditsMonthly != null ? org.customAiCreditsMonthly : (plan?.aiCreditsMonthly ?? 0);
  const extra = org.aiExtraCredits ?? 0;
  const purchased = purchasedCreditsThisMonth(db, org.id);
  const limit = planCredits < 0 ? -1 : planCredits + extra + purchased;
  const used = creditsUsedThisMonth(db, org.id);
  return {
    limit, planCredits, extraCredits: extra, purchasedCredits: purchased, used,
    remaining: limit < 0 ? null : Math.max(0, limit - used),
    percent: limit < 0 ? null : limit === 0 ? 100 : Math.min(100, Math.round((used / limit) * 100)),
    resetsAt: nextMonthStart().toISOString(),
  };
}

/** null when the organization may run the agent now, otherwise a message to show. */
export function aiCreditBlock(db: Database, org: Pick<Organization, "id" | "planId" | "aiExtraCredits" | "customAiCreditsMonthly">, agentKey: string): string | null {
  const cost = creditCost(db, agentKey);
  if (cost <= 0) return null;
  const a = aiAllowance(db, org);
  if (a.limit < 0) return null;
  if (a.limit === 0) return "AI features are not included in your plan. Upgrade or buy a credit top-up in Settings → Plan & billing.";
  if (a.used + cost > a.limit) {
    const resets = new Date(a.resetsAt).toLocaleDateString("en-US", { month: "long", day: "numeric", timeZone: "UTC" });
    return `Your AI credits for this month are used up (${a.used} of ${a.limit}; this action needs ${cost}). They reset on ${resets} — or buy a top-up in Settings → Plan & billing.`;
  }
  return null;
}

/**
 * Adds one AI run to the organization's daily usage row (call inside the same mutate() as the audit entry).
 * Returns true when this run pushed the month past 80% of the allowance for the first time.
 */
export function recordOrgUsage(db: Database, org: Pick<Organization, "id" | "planId" | "aiExtraCredits">, run: { agentKey: string; credits: number; inputTokens: number; outputTokens: number; costUsd: number | null }) {
  const before = aiAllowance(db, org);
  const day = todayUtc();
  let row = db.aiOrgUsage.find((u) => u.day === day && u.organizationId === org.id && u.agentKey === run.agentKey);
  if (!row) {
    row = { day, organizationId: org.id, agentKey: run.agentKey, requests: 0, credits: 0, inputTokens: 0, outputTokens: 0, costUsd: 0 };
    db.aiOrgUsage.push(row);
  }
  row.requests += 1;
  row.credits += run.credits;
  row.inputTokens += run.inputTokens;
  row.outputTokens += run.outputTokens;
  row.costUsd = Math.round((row.costUsd + (run.costUsd ?? 0)) * 1e6) / 1e6;
  if (before.limit <= 0 || run.credits <= 0) return false;
  const threshold = before.limit * 0.8;
  return before.used < threshold && before.used + run.credits >= threshold;
}

// ------------------------------------------------------------------------------------------- cost
/** Price for a model id: exact match, else the longest configured id it starts with (dated variants). */
export function modelPrice(db: Database, model: string) {
  const exact = db.aiModelPrices.find((p) => p.model === model);
  if (exact) return exact;
  return db.aiModelPrices.filter((p) => model.startsWith(p.model)).sort((a, b) => b.model.length - a.model.length)[0] ?? null;
}

/** USD cost of a run, or null when the model has no configured price. */
export function runCostUsd(db: Database, model: string | undefined, inputTokens: number, outputTokens: number, cacheReadTokens = 0, cacheWriteTokens = 0) {
  if (!model) return null;
  const price = modelPrice(db, model);
  if (!price) return null;
  // prompt-cache reads are billed at ~10% of the input price and cache writes at ~125%
  const input = inputTokens + cacheReadTokens * 0.1 + cacheWriteTokens * 1.25;
  return (input * price.inputPerMtok + outputTokens * price.outputPerMtok) / 1_000_000;
}

/** Cost of a recorded run (uses the price stored at run time, else today's price). */
export function auditRunCost(db: Database, l: AuditLog) {
  const m = (l.metadata ?? {}) as Record<string, unknown>;
  if (typeof m.costUsd === "number") return m.costUsd;
  const model = Array.isArray(m.models) ? String(m.models[0] ?? "") : undefined;
  return runCostUsd(db, model, Number(m.inputTokens ?? 0), Number(m.outputTokens ?? 0)) ?? 0;
}

export const usd = (n: number) => (n >= 100 ? `$${n.toFixed(0)}` : n >= 1 ? `$${n.toFixed(2)}` : `$${n.toFixed(3)}`);

/** Credits per action for the features organizations pay for, cheapest first (shown with the usage meter). */
export function creditPriceList(db: Database) {
  return AI_FEATURES.filter((f) => f.audience !== "admin" && f.audience !== "public")
    .map((f) => ({ label: f.short, credits: creditCost(db, f.agent) }))
    .filter((f) => f.credits > 0)
    .sort((a, b) => a.credits - b.credits);
}
