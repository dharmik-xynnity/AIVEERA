import type { AiAgent, AiProvider, Database } from "@/lib/types";
import { decryptSecret } from "./secret-box";
import { AiError, complete, type ChatTurn, type CompletionResult } from "./providers";

/**
 * Runs a configured agent. The agent row (Admin → AI configuration) decides the provider, model,
 * instructions and limits — features only name the agent they need.
 */

export interface AgentRun extends CompletionResult {
  agent: AiAgent;
  provider: AiProvider;
}

export function providerKey(provider: AiProvider): string | null {
  if (!provider.apiKeyEncrypted) return null;
  try {
    return decryptSecret(provider.apiKeyEncrypted);
  } catch {
    throw new AiError(`The stored API key for ${provider.name} cannot be decrypted (the platform secret changed). Enter the key again.`, "not_configured");
  }
}

/** Resolves an agent and its provider, or explains why it cannot run. */
export function resolveAgent(db: Database, agentKey: string): { agent: AiAgent; provider: AiProvider; model: string } {
  if (!db.aiSettings.enabled) throw new AiError("AI features are turned off by the platform administrator.", "not_configured");
  const agent = db.aiAgents.find((a) => a.key === agentKey);
  if (!agent || !agent.enabled) throw new AiError("This AI feature is not available right now.", "not_configured");
  const provider = db.aiProviders.find((p) => p.id === agent.providerId);
  if (!provider || !provider.enabled) throw new AiError("The AI provider for this feature is not enabled.", "not_configured");
  const model = agent.model || provider.defaultModel;
  if (!model) throw new AiError(`No model is set for "${agent.name}".`, "not_configured");
  return { agent, provider, model };
}

/** Fills the [[variables]] an agent's instructions may use. */
export function renderInstructions(template: string, vars: Record<string, string>) {
  return template.replace(/\[\[([a-z_]+)\]\]/gi, (whole, name: string) => vars[name] ?? whole);
}

export async function runAgent(
  db: Database,
  agentKey: string,
  input: { messages: ChatTurn[]; vars?: Record<string, string>; json?: boolean; signal?: AbortSignal },
): Promise<AgentRun> {
  const { agent, provider, model } = resolveAgent(db, agentKey);
  const result = await complete(provider, providerKey(provider), {
    model,
    system: renderInstructions(agent.systemPrompt, input.vars ?? {}),
    messages: input.messages,
    maxTokens: agent.maxTokens,
    temperature: agent.temperature,
    reasoningEffort: agent.reasoningEffort,
    json: input.json ?? true,
    signal: input.signal,
  });
  return { ...result, agent, provider };
}

/** For public features: the agent can run and visitors have a non-zero hourly allowance. */
export function publicAgentAvailable(db: Database, agentKey: string) {
  return db.aiSettings.publicRequestsPerHour > 0 && agentAvailable(db, agentKey);
}

/** True when the platform switch is on and the agent can run (used to show or hide AI entry points). */
export function agentAvailable(db: Database, agentKey: string) {
  try {
    resolveAgent(db, agentKey);
    return true;
  } catch {
    return false;
  }
}
