"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { assertSuperAdmin } from "@/lib/auth/session";
import { getDb, mutate } from "@/lib/db/store";
import { actorContext, recordAudit } from "@/lib/services/audit";
import { encryptSecret, secretHint } from "@/lib/ai/secret-box";
import { providerKey } from "@/lib/ai/agents";
import { AiError, complete, listModels } from "@/lib/ai/providers";
import { AI_FEATURES } from "@/lib/ai/features";
import type { AiAgent, AiProvider, AiReasoningEffort } from "@/lib/types";
import type { ActionState } from "@/components/ui/client";

/** Agents the application depends on: they can be reconfigured or disabled, but not deleted. */
const REQUIRED_AGENTS = new Set<string>(AI_FEATURES.map((f) => f.agent));

async function admin() {
  const s = await assertSuperAdmin();
  return { s, ctx: { ...(await actorContext(s.user)), organizationId: null } };
}

function refresh() {
  revalidatePath("/admin/ai");
  revalidatePath("/app/templates", "layout");
  revalidatePath("/admin/templates", "layout");
}

const str = (fd: FormData, k: string) => String(fd.get(k) ?? "").trim();
const fail = (e: unknown): ActionState => ({ error: e instanceof Error ? e.message : "Something went wrong." });
const firstIssue = (e: z.ZodError) => {
  const i = e.issues[0];
  return { error: i ? `${i.path.join(".") || "Input"}: ${i.message}` : "Invalid input." };
};
/** what is safe to record about a provider (never the key) */
const providerAudit = (p: AiProvider) => ({ name: p.name, protocol: p.protocol, baseUrl: p.baseUrl, defaultModel: p.defaultModel, enabled: p.enabled, hasKey: Boolean(p.apiKeyEncrypted) });

// ------------------------------------------------------------------------------------------- platform switch
export async function saveAiSettingsAction(_: ActionState, fd: FormData): Promise<ActionState> {
  try {
    const { s, ctx } = await admin();
    const limit = Number(str(fd, "dailyRequestsPerOrg"));
    if (!Number.isInteger(limit) || limit < 0 || limit > 100000) return { error: "Daily limit must be a whole number between 0 and 100000." };
    const publicLimit = Number(str(fd, "publicRequestsPerHour"));
    if (!Number.isInteger(publicLimit) || publicLimit < 0 || publicLimit > 10000) return { error: "The public limit must be a whole number between 0 and 10000." };
    const enabled = fd.get("enabled") === "on";
    await mutate((db) => {
      const before = { ...db.aiSettings };
      db.aiSettings = { enabled, dailyRequestsPerOrg: limit, publicRequestsPerHour: publicLimit, updatedAt: new Date().toISOString(), updatedBy: s.user.id };
      recordAudit(db, ctx, {
        action: "ai.settings_updated", entityType: "ai_settings",
        previousValue: { enabled: before.enabled, dailyRequestsPerOrg: before.dailyRequestsPerOrg, publicRequestsPerHour: before.publicRequestsPerHour },
        newValue: { enabled, dailyRequestsPerOrg: limit, publicRequestsPerHour: publicLimit },
      });
    });
    refresh();
    return { ok: true, message: enabled ? "AI features are on." : "AI features are off." };
  } catch (e) {
    return fail(e);
  }
}

// ------------------------------------------------------------------------------------------- providers
const providerSchema = z.object({
  id: z.string().regex(/^[a-z0-9][a-z0-9_-]{1,39}$/, "use 2–40 lowercase letters, numbers, - or _"),
  name: z.string().min(1).max(80),
  protocol: z.enum(["anthropic", "openai"]),
  baseUrl: z.string().url().regex(/^https?:\/\//).max(300).nullable(),
  defaultModel: z.string().max(120).nullable(),
  enabled: z.boolean(),
});

export async function saveProviderAction(existingId: string | null, _: ActionState, fd: FormData): Promise<ActionState> {
  try {
    const { ctx } = await admin();
    const parsed = providerSchema.safeParse({
      id: existingId ?? str(fd, "id").toLowerCase(),
      name: str(fd, "name"),
      protocol: str(fd, "protocol"),
      baseUrl: str(fd, "baseUrl") || null,
      defaultModel: str(fd, "defaultModel") || null,
      enabled: fd.get("enabled") === "on",
    });
    if (!parsed.success) return firstIssue(parsed.error);
    const input = parsed.data;
    const newKey = String(fd.get("apiKey") ?? "").trim();
    const clearKey = fd.get("clearKey") === "on";
    if (newKey && (newKey.length < 8 || newKey.length > 500 || /\s/.test(newKey))) return { error: "That API key doesn't look right." };

    const result = await mutate((db): ActionState => {
      const now = new Date().toISOString();
      const current = db.aiProviders.find((p) => p.id === input.id);
      if (!existingId && current) return { error: `A provider with id "${input.id}" already exists.` };
      if (existingId && !current) return { error: "Provider not found." };
      const next: AiProvider = {
        id: input.id,
        name: input.name,
        protocol: input.protocol,
        baseUrl: input.baseUrl,
        defaultModel: input.defaultModel,
        enabled: input.enabled,
        apiKeyEncrypted: newKey ? encryptSecret(newKey) : clearKey ? null : current?.apiKeyEncrypted ?? null,
        apiKeyHint: newKey ? secretHint(newKey) : clearKey ? null : current?.apiKeyHint ?? null,
        createdAt: current?.createdAt ?? now,
        updatedAt: now,
      };
      if (next.enabled && next.protocol === "anthropic" && !next.apiKeyEncrypted) return { error: "Add an API key before enabling this provider." };
      const previous = current ? providerAudit(current) : null;
      if (current) Object.assign(current, next);
      else db.aiProviders.push(next);
      recordAudit(db, ctx, {
        action: previous ? "ai.provider_updated" : "ai.provider_created",
        entityType: "ai_provider",
        entityId: next.id,
        previousValue: previous,
        newValue: providerAudit(next),
        metadata: { keyChanged: Boolean(newKey) || clearKey },
      });
      return { ok: true, message: "Provider saved." };
    });
    refresh();
    return result;
  } catch (e) {
    return fail(e);
  }
}

export async function deleteProviderAction(id: string): Promise<ActionState> {
  try {
    const { ctx } = await admin();
    const result = await mutate((db): ActionState => {
      const provider = db.aiProviders.find((p) => p.id === id);
      if (!provider) return { error: "Provider not found." };
      const users = db.aiAgents.filter((a) => a.providerId === id);
      if (users.length) return { error: `Move these agents to another provider first: ${users.map((a) => a.name).join(", ")}.` };
      db.aiProviders = db.aiProviders.filter((p) => p.id !== id);
      recordAudit(db, ctx, { action: "ai.provider_deleted", entityType: "ai_provider", entityId: id, previousValue: providerAudit(provider) });
      return { ok: true, message: "Provider deleted." };
    });
    refresh();
    return result;
  } catch (e) {
    return fail(e);
  }
}

/** Checks the stored key by listing the provider's models. */
export async function testProviderAction(id: string): Promise<{ ok: boolean; message: string; models?: string[] }> {
  try {
    await admin();
    const db = await getDb();
    const provider = db.aiProviders.find((p) => p.id === id);
    if (!provider) return { ok: false, message: "Provider not found." };
    const models = await listModels(provider, providerKey(provider));
    return { ok: true, message: `Connected · ${models.length} model${models.length === 1 ? "" : "s"} available.`, models };
  } catch (e) {
    return { ok: false, message: e instanceof AiError ? e.message : (e as Error).message };
  }
}

// ------------------------------------------------------------------------------------------- agents
const agentSchema = z.object({
  key: z.string().regex(/^[a-z0-9][a-z0-9-]{1,59}$/, "use 2–60 lowercase letters, numbers or -"),
  name: z.string().min(1).max(80),
  description: z.string().max(300),
  providerId: z.string().min(1, "choose a provider"),
  model: z.string().max(120).nullable(),
  systemPrompt: z.string().min(10, "instructions are required").max(20000),
  maxTokens: z.number().int().min(256).max(128000),
  temperature: z.number().min(0).max(2).nullable(),
  reasoningEffort: z.enum(["low", "medium", "high", "xhigh", "max"]).nullable(),
  creditCost: z.number().int().min(0, "credits must be 0 or more").max(1000),
  enabled: z.boolean(),
});

export async function saveAgentAction(existingKey: string | null, _: ActionState, fd: FormData): Promise<ActionState> {
  try {
    const { ctx } = await admin();
    const temperature = str(fd, "temperature");
    const parsed = agentSchema.safeParse({
      key: existingKey ?? str(fd, "key").toLowerCase(),
      name: str(fd, "name"),
      description: str(fd, "description"),
      providerId: str(fd, "providerId"),
      model: str(fd, "model") || null,
      systemPrompt: String(fd.get("systemPrompt") ?? "").trim(),
      maxTokens: Number(str(fd, "maxTokens")),
      temperature: temperature === "" ? null : Number(temperature),
      reasoningEffort: (str(fd, "reasoningEffort") || null) as AiReasoningEffort | null,
      creditCost: Number(str(fd, "creditCost") || "0"),
      enabled: fd.get("enabled") === "on",
    });
    if (!parsed.success) return firstIssue(parsed.error);
    const input = parsed.data;

    const result = await mutate((db): ActionState => {
      if (!db.aiProviders.some((p) => p.id === input.providerId)) return { error: "Choose a valid provider." };
      const current = db.aiAgents.find((a) => a.key === input.key);
      if (!existingKey && current) return { error: `An agent with key "${input.key}" already exists.` };
      if (existingKey && !current) return { error: "Agent not found." };
      const next: AiAgent = { ...input, updatedAt: new Date().toISOString() };
      const summary = (a: AiAgent) => ({ name: a.name, providerId: a.providerId, model: a.model, maxTokens: a.maxTokens, temperature: a.temperature, reasoningEffort: a.reasoningEffort, creditCost: a.creditCost, enabled: a.enabled, promptLength: a.systemPrompt.length });
      recordAudit(db, ctx, {
        action: current ? "ai.agent_updated" : "ai.agent_created",
        entityType: "ai_agent",
        entityId: next.key,
        previousValue: current ? summary(current) : null,
        newValue: summary(next),
        metadata: current && current.systemPrompt !== next.systemPrompt ? { instructionsChanged: true } : null,
      });
      if (current) Object.assign(current, next);
      else db.aiAgents.push(next);
      return { ok: true, message: "Agent saved." };
    });
    refresh();
    return result;
  } catch (e) {
    return fail(e);
  }
}

export async function deleteAgentAction(key: string): Promise<ActionState> {
  try {
    const { ctx } = await admin();
    if (REQUIRED_AGENTS.has(key)) return { error: "This agent is used by the application. Disable it instead of deleting it." };
    const result = await mutate((db): ActionState => {
      const agent = db.aiAgents.find((a) => a.key === key);
      if (!agent) return { error: "Agent not found." };
      db.aiAgents = db.aiAgents.filter((a) => a.key !== key);
      recordAudit(db, ctx, { action: "ai.agent_deleted", entityType: "ai_agent", entityId: key, previousValue: { name: agent.name, providerId: agent.providerId, model: agent.model } });
      return { ok: true, message: "Agent deleted." };
    });
    refresh();
    return result;
  } catch (e) {
    return fail(e);
  }
}

/** Sends a tiny request through the agent's provider and model to confirm they work together. */
export async function testAgentAction(key: string): Promise<{ ok: boolean; message: string }> {
  try {
    await admin();
    const db = await getDb();
    const agent = db.aiAgents.find((a) => a.key === key);
    if (!agent) return { ok: false, message: "Agent not found." };
    const provider = db.aiProviders.find((p) => p.id === agent.providerId);
    if (!provider) return { ok: false, message: "The agent's provider no longer exists." };
    const model = agent.model || provider.defaultModel;
    if (!model) return { ok: false, message: "No model is set for this agent or its provider." };
    const started = Date.now();
    const result = await complete(provider, providerKey(provider), {
      model,
      system: "You are a connectivity check. Reply with the JSON object {\"ok\": true} and nothing else.",
      messages: [{ role: "user", content: "Connectivity check." }],
      maxTokens: Math.min(agent.maxTokens, 1024),
      temperature: agent.temperature,
      reasoningEffort: agent.reasoningEffort,
      json: true,
    });
    return { ok: true, message: `${result.model} answered in ${((Date.now() - started) / 1000).toFixed(1)} s (${result.inputTokens + result.outputTokens} tokens).` };
  } catch (e) {
    return { ok: false, message: e instanceof AiError ? e.message : (e as Error).message };
  }
}

// ------------------------------------------------------------------------------------------- model prices
const priceSchema = z.object({
  model: z.string().trim().min(1, "enter a model id").max(120),
  inputPerMtok: z.number().min(0).max(10000),
  outputPerMtok: z.number().min(0).max(10000),
});

/** Adds or updates the USD price per million tokens for a model (used by the AI cost dashboard). */
export async function saveModelPriceAction(_: ActionState, fd: FormData): Promise<ActionState> {
  try {
    const { ctx } = await admin();
    const parsed = priceSchema.safeParse({ model: str(fd, "model"), inputPerMtok: Number(str(fd, "inputPerMtok")), outputPerMtok: Number(str(fd, "outputPerMtok")) });
    if (!parsed.success) return firstIssue(parsed.error);
    const p = parsed.data;
    await mutate((db) => {
      const current = db.aiModelPrices.find((m) => m.model === p.model);
      const previous = current ? { inputPerMtok: current.inputPerMtok, outputPerMtok: current.outputPerMtok } : null;
      if (current) Object.assign(current, { inputPerMtok: p.inputPerMtok, outputPerMtok: p.outputPerMtok, updatedAt: new Date().toISOString() });
      else db.aiModelPrices.push({ ...p, updatedAt: new Date().toISOString() });
      recordAudit(db, ctx, { action: "ai.price_updated", entityType: "ai_model_price", entityId: p.model, previousValue: previous, newValue: { inputPerMtok: p.inputPerMtok, outputPerMtok: p.outputPerMtok } });
    });
    refresh();
    return { ok: true, message: `Price saved for ${p.model}.` };
  } catch (e) {
    return fail(e);
  }
}

export async function deleteModelPriceAction(model: string): Promise<ActionState> {
  try {
    const { ctx } = await admin();
    await mutate((db) => {
      const current = db.aiModelPrices.find((m) => m.model === model);
      if (!current) return;
      db.aiModelPrices = db.aiModelPrices.filter((m) => m.model !== model);
      recordAudit(db, ctx, { action: "ai.price_deleted", entityType: "ai_model_price", entityId: model, previousValue: { inputPerMtok: current.inputPerMtok, outputPerMtok: current.outputPerMtok } });
    });
    refresh();
    return { ok: true, message: "Price removed." };
  } catch (e) {
    return fail(e);
  }
}
