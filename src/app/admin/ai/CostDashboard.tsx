import { getTr } from "@/lib/i18n/server";
import Link from "next/link";
import { CircleDollarSign, Coins, Globe, Percent } from "lucide-react";
import { StatCard } from "@/components/ui";
import { AI_FEATURES } from "@/lib/ai/features";
import { aiRunsSince } from "@/lib/db/logs";
import { aiAllowance, auditRunCost, monthStart, runCostUsd, usd } from "@/lib/ai/credits";
import type { AuditLog, Database } from "@/lib/types";
import { cn } from "@/lib/utils";

/** AI cost and usage for the current calendar month, by feature and by organization, with plan revenue for context. */
export async function CostDashboard({ db }: { db: Database }) {
  const tr = await getTr();
  const start = monthStart();
  const prevStart = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() - 1, 1));
  const recorded = await aiRunsSince(prevStart);
  const runs = recorded.filter((l) => l.createdAt >= start.toISOString());
  const prevRuns = recorded.filter((l) => l.createdAt < start.toISOString());
  const meta = (l: AuditLog) => (l.metadata ?? {}) as Record<string, unknown>;
  const agentOf = (l: AuditLog) => String(meta(l).agent ?? (l.entityType === "ai_agent" ? l.entityId : "") ?? "");
  const shortOf = (agent: string, action: string) =>
    AI_FEATURES.find((f) => f.agent === agent)?.short ?? AI_FEATURES.find((f) => f.audit === action)?.short ?? action;

  // public usage (not tied to an organization)
  const dayStart = start.toISOString().slice(0, 10);
  const publicRows = db.aiPublicUsage.filter((u) => u.day >= dayStart);
  const publicCost = publicRows.reduce((s, u) => s + (runCostUsd(db, u.model, u.inputTokens, u.outputTokens) ?? 0), 0);
  const publicRequests = publicRows.reduce((s, u) => s + u.requests, 0);

  const orgCost = runs.filter((l) => l.organizationId).reduce((s, l) => s + auditRunCost(db, l), 0);
  const adminCost = runs.filter((l) => !l.organizationId).reduce((s, l) => s + auditRunCost(db, l), 0);
  const total = orgCost + adminCost + publicCost;
  const prevTotal = prevRuns.reduce((s, l) => s + auditRunCost(db, l), 0);
  const credits = runs.reduce((s, l) => s + Number(meta(l).credits ?? 0), 0);

  // monthly subscription revenue (yearly plans spread over 12 months)
  const revenue = db.organizations.filter((o) => o.verificationStatus !== "suspended").reduce((s, o) => {
    const plan = db.plans.find((p) => p.id === o.planId);
    if (!plan) return s;
    return s + (o.billingCycle === "yearly" ? (plan.priceYearly ?? 0) / 12 : plan.priceMonthly ?? 0);
  }, 0);
  const share = revenue > 0 ? (total / revenue) * 100 : null;

  // by feature
  const byFeature = new Map<string, { runs: number; tokens: number; cost: number; credits: number }>();
  for (const l of runs) {
    const k = shortOf(agentOf(l), l.action);
    const e = byFeature.get(k) ?? { runs: 0, tokens: 0, cost: 0, credits: 0 };
    e.runs += 1;
    e.tokens += Number(meta(l).inputTokens ?? 0) + Number(meta(l).outputTokens ?? 0);
    e.cost += auditRunCost(db, l);
    e.credits += Number(meta(l).credits ?? 0);
    byFeature.set(k, e);
  }
  for (const u of publicRows) {
    const k = `${shortOf(u.agentKey, "")} (public)`;
    const e = byFeature.get(k) ?? { runs: 0, tokens: 0, cost: 0, credits: 0 };
    e.runs += u.requests;
    e.tokens += u.inputTokens + u.outputTokens;
    e.cost += runCostUsd(db, u.model, u.inputTokens, u.outputTokens) ?? 0;
    byFeature.set(k, e);
  }
  const features = [...byFeature.entries()].sort((a, b) => b[1].cost - a[1].cost);

  // by organization
  const orgs = db.organizations.map((o) => {
    const own = runs.filter((l) => l.organizationId === o.id);
    const plan = db.plans.find((p) => p.id === o.planId);
    const monthlyRevenue = o.billingCycle === "yearly" ? (plan?.priceYearly ?? 0) / 12 : plan?.priceMonthly ?? 0;
    const cost = own.reduce((s, l) => s + auditRunCost(db, l), 0);
    return { o, plan, allowance: aiAllowance(db, o), runs: own.length, cost, monthlyRevenue };
  }).filter((x) => x.runs > 0 || x.allowance.used > 0).sort((a, b) => b.cost - a.cost).slice(0, 15);

  const monthName = start.toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });

  return (
    <section className="space-y-4">
      <div>
        <h2 className="text-base font-semibold text-slate-900">{tr("AI cost · {0}", monthName)}</h2>
        <p className="text-[13px] text-slate-500">{tr("Cost is calculated from recorded tokens and the model prices below. Organizations use their plan's monthly AI credits; administrator tools and public features are platform cost.")}</p>
      </div>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard label={tr("AI cost this month")} value={usd(total)} icon={CircleDollarSign} hint={tr("Last month {0}", usd(prevTotal))} />
        <StatCard label={tr("Credits used")} value={credits.toLocaleString("en-US")} icon={Coins} tone="violet" hint={tr("{0} AI requests by organizations and admins", runs.length.toLocaleString("en-US"))} />
        <StatCard label={tr("AI cost vs. plan revenue")} value={share == null ? "—" : `${share.toFixed(1)}%`} icon={Percent} tone={share != null && share > 25 ? "red" : share != null && share > 10 ? "amber" : "green"} hint={tr("Monthly subscription revenue {0}", usd(revenue))} />
        <StatCard label={tr("Public AI (platform cost)")} value={usd(publicCost)} icon={Globe} tone="slate" hint={tr("{0} visitor requests", publicRequests.toLocaleString("en-US"))} />
      </div>

      <div className="grid gap-4 xl:grid-cols-2">
        <div className="card overflow-hidden">
          <div className="card-header"><h3 className="card-title">{tr("By feature")}</h3></div>
          {features.length === 0 ? <p className="px-5 py-6 text-sm text-slate-500">{tr("No AI usage yet this month.")}</p> : (
            <table className="table">
              <thead><tr><th>{tr("Feature")}</th><th className="text-right">{tr("Requests")}</th><th className="text-right">{tr("Tokens")}</th><th className="text-right">{tr("Credits")}</th><th className="text-right">{tr("Cost")}</th><th className="text-right">{tr("Per request")}</th></tr></thead>
              <tbody>
                {features.map(([k, e]) => (
                  <tr key={k}>
                    <td className="font-medium">{k}</td>
                    <td className="text-right tabular-nums">{e.runs.toLocaleString("en-US")}</td>
                    <td className="text-right text-xs tabular-nums text-slate-500">{e.tokens.toLocaleString("en-US")}</td>
                    <td className="text-right tabular-nums">{e.credits.toLocaleString("en-US")}</td>
                    <td className="text-right tabular-nums">{usd(e.cost)}</td>
                    <td className="text-right text-xs tabular-nums text-slate-500">{e.runs ? usd(e.cost / e.runs) : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        <div className="card overflow-hidden">
          <div className="card-header"><h3 className="card-title">{tr("By organization")}</h3></div>
          {orgs.length === 0 ? <p className="px-5 py-6 text-sm text-slate-500">{tr("No organization has used AI this month.")}</p> : (
            <table className="table">
              <thead><tr><th>{tr("Organization")}</th><th>{tr("Credits")}</th><th className="text-right">{tr("Cost")}</th><th className="text-right">{tr("Plan / month")}</th><th className="text-right">{tr("Cost share")}</th></tr></thead>
              <tbody>
                {orgs.map(({ o, plan, allowance, cost, monthlyRevenue }) => {
                  const pct = allowance.limit > 0 ? Math.min(100, (allowance.used / allowance.limit) * 100) : 0;
                  const shareOrg = monthlyRevenue > 0 ? (cost / monthlyRevenue) * 100 : null;
                  return (
                    <tr key={o.id}>
                      <td><Link href={`/admin/organizations/${o.id}`} className="font-medium text-slate-900 hover:underline">{o.name}</Link><p className="text-xs text-slate-500">{plan?.name}</p></td>
                      <td className="min-w-[130px]">
                        <p className="text-xs tabular-nums">{allowance.used.toLocaleString("en-US")} / {allowance.limit < 0 ? "∞" : allowance.limit.toLocaleString("en-US")}</p>
                        {allowance.limit > 0 && <div className="mt-1 h-1.5 rounded-full bg-slate-100"><div className={cn("h-full rounded-full", pct >= 90 ? "bg-red-500" : "bg-violet-500")} style={{ width: `${pct}%` }} /></div>}
                      </td>
                      <td className="text-right tabular-nums">{usd(cost)}</td>
                      <td className="text-right tabular-nums text-slate-600">{monthlyRevenue ? usd(monthlyRevenue) : tr("Free")}</td>
                      <td className={cn("text-right tabular-nums", shareOrg != null && shareOrg > 25 ? "font-semibold text-red-600" : "text-slate-600")}>{shareOrg == null ? (cost > 0 ? tr("unpaid") : "—") : `${shareOrg.toFixed(1)}%`}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </section>
  );
}
