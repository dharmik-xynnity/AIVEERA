import { recordAudit, type ActorContext } from "@/lib/services/audit";
import { queueEmail } from "@/lib/services/mail";
import type { Database, Organization } from "@/lib/types";
import { appUrl } from "@/lib/utils";
import { aiAllowance, creditCost, recordOrgUsage, runCostUsd } from "./credits";

/**
 * Records one AI run (call inside mutate()): the audit entry, the organization's usage row (credit metering) and,
 * when the run pushes the month past 80% of the allowance, a one-off warning to the organization's admins.
 */
export function recordAiRun(
  db: Database,
  actor: ActorContext,
  run: {
    org: Organization | null;
    agentKey: string;
    auditAction: string;
    entity?: { type: string; id: string | null };
    model: string | undefined;
    inputTokens: number;
    outputTokens: number;
    cacheReadTokens?: number;
    cacheWriteTokens?: number;
    /** precomputed cost when a request used several model calls */
    costUsd?: number | null;
    metadata?: Record<string, unknown>;
  },
) {
  const credits = run.org ? creditCost(db, run.agentKey) : 0;
  const costUsd = run.costUsd !== undefined ? run.costUsd : runCostUsd(db, run.model, run.inputTokens, run.outputTokens, run.cacheReadTokens, run.cacheWriteTokens);
  recordAudit(db, { ...actor, organizationId: run.org?.id ?? null }, {
    action: run.auditAction,
    entityType: run.entity?.type ?? "ai_agent",
    entityId: run.entity?.id ?? run.agentKey,
    organizationId: run.org?.id ?? null,
    metadata: {
      agent: run.agentKey,
      models: run.model ? [run.model] : [],
      inputTokens: run.inputTokens,
      outputTokens: run.outputTokens,
      ...(run.cacheReadTokens ? { cacheReadTokens: run.cacheReadTokens } : {}),
      ...(run.cacheWriteTokens ? { cacheWriteTokens: run.cacheWriteTokens } : {}),
      credits,
      ...(costUsd != null ? { costUsd: Math.round(costUsd * 1e6) / 1e6 } : {}),
      ...(run.metadata ?? {}),
    },
  });
  if (!run.org) return;
  const crossed = recordOrgUsage(db, run.org, { agentKey: run.agentKey, credits, inputTokens: run.inputTokens, outputTokens: run.outputTokens, costUsd });
  if (crossed) notifyCreditsLow(db, actor, run.org);
}

/** Emails the organization's admins when a run takes the month past 80% of the AI credits. */
function notifyCreditsLow(db: Database, actor: ActorContext, org: Organization) {
  const a = aiAllowance(db, org);
  const admins = db.users.filter((u) => u.status === "active" && (
    (u.organizationId === org.id && u.role === "org_admin")
    || (db.memberships ?? []).some((m) => m.userId === u.id && m.organizationId === org.id && m.role === "org_admin" && m.status === "active")
  ));
  const resetDate = new Date(a.resetsAt).toLocaleDateString("en-US", { month: "long", day: "numeric", timeZone: "UTC" });
  for (const u of admins) {
    queueEmail(db, "ai_credits_low", u.email, {
      name: u.name, organization: org.name, used: String(a.used), limit: String(a.limit), percent: String(a.percent ?? 80),
      resetDate, link: `${appUrl()}/app/settings/billing`,
    }, org);
  }
  recordAudit(db, { ...actor, organizationId: org.id }, {
    action: "ai.credits_low_notified", entityType: "organization", entityId: org.id, organizationId: org.id,
    metadata: { used: a.used, limit: a.limit, recipients: admins.length },
  });
}
