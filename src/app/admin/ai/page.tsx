import { getTr } from "@/lib/i18n/server";
import { Bot, Cpu, PlugZap, Sparkles } from "lucide-react";
import { aiRunsSince } from "@/lib/db/logs";
import { PageHeader, StatCard } from "@/components/ui";
import { requireSuperAdmin } from "@/lib/auth/session";
import { getDb } from "@/lib/db/store";
import { AI_FEATURES } from "@/lib/ai/features";
import { modelPrice } from "@/lib/ai/credits";
import { CostDashboard } from "./CostDashboard";
import { ModelPrices } from "./CostForms";
import { AgentCard, AiSettingsForm, NewAgentButton, NewProviderButton, ProviderCard, type AgentView, type ProviderView } from "./AiForms";

export async function generateMetadata() {
  return { title: (await getTr())("AI configuration") };
}

const REQUIRED = new Set<string>(AI_FEATURES.map((f) => f.agent));
const USED_BY: Record<string, string> = Object.fromEntries(AI_FEATURES.map((f) => [f.agent, f.usedBy]));

export default async function AiConfigurationPage() {
  const tr = await getTr();
  await requireSuperAdmin();
  const db = await getDb();

  // view models: encrypted keys never leave the server
  const providers: ProviderView[] = db.aiProviders.map((p) => ({
    id: p.id, name: p.name, protocol: p.protocol, baseUrl: p.baseUrl, defaultModel: p.defaultModel, enabled: p.enabled,
    hasKey: Boolean(p.apiKeyEncrypted), keyHint: p.apiKeyHint, agentCount: db.aiAgents.filter((a) => a.providerId === p.id).length,
  }));
  const agents: AgentView[] = db.aiAgents.map((a) => ({ ...a, required: REQUIRED.has(a.key), usedBy: USED_BY[a.key] ?? null }));

  const runs = await aiRunsSince(new Date(Date.now() - 30 * 864e5));
  const tokens = runs.reduce((sum, l) => sum + Number(l.metadata?.inputTokens ?? 0) + Number(l.metadata?.outputTokens ?? 0), 0);
  const orgs = new Set(runs.map((l) => l.organizationId).filter(Boolean)).size;
  const live = agents.filter((a) => a.enabled && providers.find((p) => p.id === a.providerId)?.enabled).length;
  const ready = db.aiSettings.enabled && live > 0;

  return (
    <div className="space-y-6">
      <PageHeader
        title={tr("AI configuration")}
        description={tr("Connect any AI platform, then choose which provider, model and instructions each AI feature uses. Nothing about models or prompts is fixed in the application.")}
      />

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard label={tr("Status")} value={ready ? tr("Live") : db.aiSettings.enabled ? tr("Needs setup") : tr("Off")} icon={Sparkles} hint={ready ? tr("{0} of {1} AI features available", live, agents.length) : tr("AI features hidden")} />
        <StatCard label={tr("Providers enabled")} value={`${providers.filter((p) => p.enabled).length} / ${providers.length}`} icon={PlugZap} />
        <StatCard label={tr("AI requests · 30 days")} value={runs.length.toLocaleString("en-US")} icon={Bot} hint={tr("{0} organization{1}", orgs, orgs === 1 ? "" : "s")} />
        <StatCard label={tr("Tokens · 30 days")} value={tokens.toLocaleString("en-US")} icon={Cpu} />
      </div>

      <CostDashboard db={db} />

      <AiSettingsForm settings={{ enabled: db.aiSettings.enabled, dailyRequestsPerOrg: db.aiSettings.dailyRequestsPerOrg, publicRequestsPerHour: db.aiSettings.publicRequestsPerHour }} />

      <section>
        <div className="mb-3 flex items-end justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-slate-900">{tr("Providers")}</h2>
            <p className="text-[13px] text-slate-500">{tr("Anthropic uses its own API. OpenAI, Google Gemini, Azure OpenAI, Groq, Mistral, OpenRouter, DeepSeek and Ollama use the OpenAI-compatible protocol with their base URL.")}</p>
          </div>
          <NewProviderButton />
        </div>
        <div className="grid gap-3 lg:grid-cols-3">
          {providers.map((p) => <ProviderCard key={p.id} p={p} />)}
        </div>
      </section>

      <section>
        <div className="mb-3 flex items-end justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-slate-900">{tr("Agents")}</h2>
            <p className="text-[13px] text-slate-500">{tr("Each AI feature runs an agent. Change its provider, model or instructions here and the feature uses them immediately.")}</p>
          </div>
          <NewAgentButton providers={providers} />
        </div>
        <div className="grid gap-3 lg:grid-cols-2">
          {agents.map((a) => <AgentCard key={a.key} a={a} providers={providers} />)}
        </div>
      </section>

      <ModelPrices
        prices={db.aiModelPrices.map((m) => ({ model: m.model, inputPerMtok: m.inputPerMtok, outputPerMtok: m.outputPerMtok }))}
        missing={[...new Set(db.aiAgents.map((a) => a.model || db.aiProviders.find((p) => p.id === a.providerId)?.defaultModel || "").filter((m) => m && !modelPrice(db, m)))]}
      />
    </div>
  );
}
