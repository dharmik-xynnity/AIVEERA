import { getSession, type SessionContext } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/rbac";
import { getDb, mutate } from "@/lib/db/store";
import { getClientInfo, rateLimit, type ClientInfo } from "@/lib/security";
import { actorContext } from "@/lib/services/audit";
import type { Database, Organization, Permission } from "@/lib/types";
import { agentAvailable, runAgent } from "./agents";
import { featureFor, type AiAgentKey } from "./features";
import { aiCreditBlock, requestsToday } from "./credits";
import { recordAiRun } from "./usage";
import { AiError, parseJsonReply, type ChatTurn } from "./providers";

/**
 * Shared runner for AI features: checks who may use it, applies the daily (organization) or hourly (public visitor)
 * limit, runs the configured agent, validates the JSON reply and records the run in the audit log.
 * Features supply only the prompt input and how to validate the reply.
 */

export type AiResult<T> = { ok: true; data: T } | { ok: false; error: string };

export interface AiRunContext {
  db: Database;
  session: SessionContext | null;
  /** the signed-in organization (null for platform administrators and public visitors) */
  org: Organization | null;
  isPlatform: boolean;
  client: ClientInfo;
}

export async function runAiFeature<T>(opts: {
  agent: AiAgentKey;
  /** extra permission for organization users */
  permission?: Permission;
  build: (ctx: AiRunContext) => { messages: ChatTurn[]; vars?: Record<string, string> } | Promise<{ messages: ChatTurn[]; vars?: Record<string, string> }>;
  /** validates the parsed JSON reply; throw AiError when it is unusable */
  parse: (reply: Record<string, unknown>, ctx: AiRunContext) => T;
  /** extra audit metadata (never personal data) */
  metadata?: (data: T) => Record<string, unknown>;
  entity?: { type: string; id: string | null };
}): Promise<AiResult<T>> {
  const feature = featureFor(opts.agent);
  const session = await getSession();
  const isPlatform = session?.user.role === "super_admin";
  const org = !isPlatform ? session?.org ?? null : null;

  // ---- access
  if (feature.audience !== "public") {
    if (!session) return { ok: false, error: "Your session has expired. Sign in again." };
    if (feature.audience === "admin" && !isPlatform) return { ok: false, error: "Not authorized." };
    if (feature.audience === "org" && (isPlatform || !org)) return { ok: false, error: "Not authorized." };
    if (!isPlatform && !org) return { ok: false, error: "Not authorized." };
    if (org && opts.permission && !hasPermission(session.user, opts.permission)) return { ok: false, error: "You don't have permission to do this." };
  }

  const db = await getDb();
  const client = await getClientInfo();
  if (!agentAvailable(db, opts.agent)) return { ok: false, error: "This AI feature is not available right now." };

  // ---- limits
  if (feature.audience === "public") {
    const perHour = db.aiSettings.publicRequestsPerHour;
    if (perHour <= 0 || !(await rateLimit(`ai:${opts.agent}:${client.ip}`, perHour, 3600_000)).allowed) {
      return { ok: false, error: "You've reached the limit for AI help. Please try again later." };
    }
  } else if (org) {
    const limit = db.aiSettings.dailyRequestsPerOrg;
    if (requestsToday(db, org.id) >= limit) return { ok: false, error: `Your organization has reached today's safety limit of ${limit} AI requests. Try again tomorrow.` };
    const block = aiCreditBlock(db, org, opts.agent);
    if (block) return { ok: false, error: block };
  }

  const ctx: AiRunContext = { db, session, org, isPlatform, client };
  const started = Date.now();
  try {
    const input = await opts.build(ctx);
    const run = await runAgent(db, opts.agent, { messages: input.messages, vars: input.vars });
    const data = opts.parse(parseJsonReply<Record<string, unknown>>(run.text), ctx);
    if (feature.audience === "public") await recordPublicUsage(opts.agent, run.model, run.inputTokens, run.outputTokens);
    if (feature.audit && session) {
      const actor = { ...(await actorContext(session.user)), organizationId: org?.id ?? null };
      await mutate((d) => recordAiRun(d, actor, {
        org: org ? d.organizations.find((o) => o.id === org.id) ?? null : null,
        agentKey: opts.agent,
        auditAction: feature.audit!,
        entity: opts.entity,
        model: run.model,
        inputTokens: run.inputTokens,
        outputTokens: run.outputTokens,
        cacheReadTokens: run.cacheReadTokens,
        cacheWriteTokens: run.cacheWriteTokens,
        metadata: { durationMs: Date.now() - started, ...(opts.metadata?.(data) ?? {}) },
      }));
    }
    return { ok: true, data };
  } catch (error) {
    if (error instanceof AiError) return { ok: false, error: error.message };
    console.error(`[ai] ${opts.agent} failed`, error);
    return { ok: false, error: "The AI assistant ran into a problem. Try again." };
  }
}

/** Adds a public run to today's totals (public features have no organization or audit entry). */
async function recordPublicUsage(agentKey: string, model: string, inputTokens: number, outputTokens: number) {
  const day = new Date().toISOString().slice(0, 10);
  await mutate((db) => {
    let row = db.aiPublicUsage.find((u) => u.day === day && u.agentKey === agentKey && u.model === model);
    if (!row) {
      row = { day, agentKey, model, requests: 0, inputTokens: 0, outputTokens: 0 };
      db.aiPublicUsage.push(row);
    }
    row.requests += 1;
    row.inputTokens += inputTokens;
    row.outputTokens += outputTokens;
  }).catch((e) => console.error("[ai] could not record public usage", e));
}

// ------------------------------------------------------------------------------------------- reply helpers
export const str = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");
export const strList = (v: unknown, max = 10, len = 300) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && x.trim() !== "").slice(0, max).map((x) => x.trim().slice(0, len)) : []);
export function oneOf<T extends string>(v: unknown, options: readonly T[], fallback: T): T {
  return options.includes(v as T) ? (v as T) : fallback;
}
export function requireText(v: unknown, max: number, what = "an answer") {
  const s = str(v, max);
  if (!s) throw new AiError(`The AI did not return ${what}. Try again.`, "invalid_output");
  return s;
}
/** "jane.doe@example.com" → "j•••@example.com" (keeps the domain, which is useful context, but not the person) */
export function maskEmail(email: string | null | undefined) {
  if (!email) return null;
  const [user, domain] = email.split("@");
  return domain ? `${user.slice(0, 1)}•••@${domain}` : "•••";
}
