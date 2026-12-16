"use client";

import { useTr } from "#tr";
import { useRouter } from "next/navigation";
import { confirmDialog } from "@/components/ui/dialogs";
import { useActionState, useEffect, useRef, useState, useTransition } from "react";
import { Bot, CheckCircle2, KeyRound, Loader2, Pencil, PlugZap, Plus, RefreshCw, Trash2, XCircle } from "lucide-react";
import { FormMessage, Modal, SubmitButton, type ActionState } from "@/components/ui/client";
import type { AiAgent, AiProtocol } from "@/lib/types";
import { cn } from "@/lib/utils";
import {
  deleteAgentAction, deleteProviderAction, saveAgentAction, saveAiSettingsAction, saveProviderAction, testAgentAction, testProviderAction,
} from "./actions";

export interface ProviderView {
  id: string;
  name: string;
  protocol: AiProtocol;
  baseUrl: string | null;
  defaultModel: string | null;
  enabled: boolean;
  hasKey: boolean;
  keyHint: string | null;
  agentCount: number;
}
export type AgentView = AiAgent & { required: boolean; usedBy: string | null };

/** Convenience starting points for the "Add provider" form (the saved values are what the application uses). */
const PRESETS: { label: string; id: string; name: string; protocol: AiProtocol; baseUrl: string }[] = [
  { label: "Azure OpenAI", id: "azure-openai", name: "Azure OpenAI", protocol: "openai", baseUrl: "https://YOUR-RESOURCE.openai.azure.com/openai/v1" },
  { label: "Groq", id: "groq", name: "Groq", protocol: "openai", baseUrl: "https://api.groq.com/openai/v1" },
  { label: "Mistral", id: "mistral", name: "Mistral AI", protocol: "openai", baseUrl: "https://api.mistral.ai/v1" },
  { label: "OpenRouter", id: "openrouter", name: "OpenRouter", protocol: "openai", baseUrl: "https://openrouter.ai/api/v1" },
  { label: "DeepSeek", id: "deepseek", name: "DeepSeek", protocol: "openai", baseUrl: "https://api.deepseek.com/v1" },
  { label: "xAI", id: "xai", name: "xAI", protocol: "openai", baseUrl: "https://api.x.ai/v1" },
  { label: "Ollama (local)", id: "ollama", name: "Ollama", protocol: "openai", baseUrl: "http://localhost:11434/v1" },
];
const PROTOCOL_LABEL: Record<AiProtocol, string> = { anthropic: "Anthropic API", openai: "OpenAI-compatible" };

/** After a successful save: refresh the server data once, then close (the result object identity marks each save). */
function useRefreshOnOk(state: ActionState, onOk?: () => void) {
  const router = useRouter();
  const onOkRef = useRef(onOk);
  useEffect(() => { onOkRef.current = onOk; });
  useEffect(() => {
    if (!state?.ok) return;
    router.refresh();
    const id = setTimeout(() => onOkRef.current?.(), 700);
    return () => clearTimeout(id);
  }, [state, router]);
}

function Toggle({ name, checked, onChange, label, hint }: { name: string; checked: boolean; onChange: (v: boolean) => void; label: string; hint?: string }) {
  return (
    <label className="flex cursor-pointer items-start gap-3">
      <input type="checkbox" name={name} checked={checked} onChange={(e) => onChange(e.target.checked)} className="peer sr-only" />
      <span className={cn("relative mt-0.5 h-5 w-9 shrink-0 rounded-full transition peer-focus-visible:ring-2 peer-focus-visible:ring-brand-400", checked ? "bg-brand-600" : "bg-slate-300")}>
        <span className={cn("absolute top-0.5 left-0.5 h-4 w-4 rounded-full bg-white shadow transition", checked && "translate-x-4")} />
      </span>
      <span>
        <span className="block text-sm font-medium text-slate-800">{label}</span>
        {hint && <span className="block text-xs text-slate-500">{hint}</span>}
      </span>
    </label>
  );
}

function ResultLine({ result }: { result: { ok: boolean; message: string } | null }) {
  const tr = useTr();
  if (!result) return null;
  return (
    <p className={cn("mt-2 flex items-start gap-1.5 text-xs", result.ok ? "text-emerald-700" : "text-red-600")}>
      {result.ok ? <CheckCircle2 className="mt-px h-3.5 w-3.5 shrink-0" /> : <XCircle className="mt-px h-3.5 w-3.5 shrink-0" />}
      <span className="break-words">{tr.message(result.message)}</span>
    </p>
  );
}

// ============================================================================================ platform switch
export function AiSettingsForm({ settings }: { settings: { enabled: boolean; dailyRequestsPerOrg: number; publicRequestsPerHour: number } }) {
  const tr = useTr();
  const [state, action] = useActionState(saveAiSettingsAction, null);
  const [enabled, setEnabled] = useState(settings.enabled);
  const [limit, setLimit] = useState(String(settings.dailyRequestsPerOrg));
  const [publicLimit, setPublicLimit] = useState(String(settings.publicRequestsPerHour));
  useRefreshOnOk(state);
  return (
    <form action={action} className="card">
      <div className="card-header"><h2 className="card-title">{tr("Platform switch")}</h2></div>
      <div className="card-body grid gap-5 md:grid-cols-[1fr_240px_240px] md:items-start">
        <Toggle name="enabled" checked={enabled} onChange={setEnabled} label={tr("Enable AI features")}
          hint={tr("When off, every AI entry point is hidden across the platform, whatever the provider settings.")} />
        <label>
          <span className="label">{tr("Safety limit · requests per organization per day")}</span>
          <input name="dailyRequestsPerOrg" type="number" min={0} max={100000} value={limit} onChange={(e) => setLimit(e.target.value)} className="input" required />
          <span className="hint">{tr("Stops runaway use. Monthly allowances come from each plan's AI credits.")}</span>
        </label>
        <label>
          <span className="label">{tr("Public requests per visitor per hour")}</span>
          <input name="publicRequestsPerHour" type="number" min={0} max={10000} value={publicLimit} onChange={(e) => setPublicLimit(e.target.value)} className="input" required />
          <span className="hint">{tr("Verification page assistant and document check. 0 turns them off.")}</span>
        </label>
      </div>
      <div className="card-footer flex items-center justify-between gap-3">
        <FormMessage state={state} />
        <SubmitButton className="btn-primary ml-auto" pendingText={tr("Saving…")}>{tr("Save")}</SubmitButton>
      </div>
    </form>
  );
}

// ============================================================================================ providers
export function ProviderCard({ p }: { p: ProviderView }) {
  const tr = useTr();
  const router = useRouter();
  const [edit, setEdit] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [pending, start] = useTransition();
  return (
    <div className="card flex flex-col p-4">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <PlugZap className={cn("h-4 w-4 shrink-0", p.enabled ? "text-brand-600" : "text-slate-400")} />
            <h3 className="truncate text-sm font-semibold text-slate-900">{p.name}</h3>
          </div>
          <p className="mt-0.5 font-mono text-[11px] text-slate-400">{p.id}</p>
        </div>
        <span className={cn("shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium", p.enabled ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-500")}>{p.enabled ? tr("Enabled") : tr("Disabled")}</span>
      </div>
      <dl className="mt-3 space-y-1.5 text-xs">
        <div className="flex justify-between gap-3"><dt className="text-slate-500">{tr("Protocol")}</dt><dd className="text-slate-800">{tr(PROTOCOL_LABEL[p.protocol])}</dd></div>
        <div className="flex justify-between gap-3"><dt className="text-slate-500">{tr("Base URL")}</dt><dd className="truncate text-slate-800" title={p.baseUrl ?? ""}>{p.baseUrl ?? tr("Default")}</dd></div>
        <div className="flex justify-between gap-3"><dt className="text-slate-500">{tr("Default model")}</dt><dd className="truncate font-mono text-slate-800">{p.defaultModel ?? "—"}</dd></div>
        <div className="flex justify-between gap-3">
          <dt className="text-slate-500">{tr("API key")}</dt>
          <dd className={cn("flex items-center gap-1", p.hasKey ? "text-slate-800" : "text-amber-700")}><KeyRound className="h-3 w-3" />{p.hasKey ? `Stored${p.keyHint ? ` · ••••${p.keyHint}` : ""}` : tr("Not set")}</dd>
        </div>
        <div className="flex justify-between gap-3"><dt className="text-slate-500">{tr("Used by")}</dt><dd className="text-slate-800">{tr("{0} agent{1}", p.agentCount, p.agentCount === 1 ? "" : "s")}</dd></div>
      </dl>
      <ResultLine result={result} />
      <div className="mt-auto flex gap-1.5 pt-4">
        <button className="btn-secondary btn-sm" disabled={pending || (!p.hasKey && p.protocol === "anthropic")} onClick={() => start(async () => setResult(await testProviderAction(p.id)))}>
          {pending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}{" "}{tr("Test")}
        </button>
        <button className="btn-secondary btn-sm" onClick={() => setEdit(true)}><Pencil className="h-3.5 w-3.5" />{" "}{tr("Edit")}</button>
        <button className="btn-icon ml-auto text-slate-400 hover:text-red-600" aria-label={tr("Delete {0}", p.name)} disabled={pending}
          onClick={async () => {
            if (!(await confirmDialog({ title: tr("Delete the provider “{0}”?", p.name), message: tr("Its stored API key is deleted too."), confirmLabel: tr("Delete provider"), danger: true }))) return;
            start(async () => {
              const r = await deleteProviderAction(p.id);
              setResult(r?.error ? { ok: false, message: r.error } : null);
              router.refresh();
            });
          }}>
          <Trash2 className="h-4 w-4" />
        </button>
      </div>
      {edit && <ProviderModal open onClose={() => setEdit(false)} provider={p} />}
    </div>
  );
}

export function NewProviderButton() {
  const tr = useTr();
  const [open, setOpen] = useState(false);
  return (
    <>
      <button className="btn-secondary btn-sm shrink-0" onClick={() => setOpen(true)}><Plus className="h-3.5 w-3.5" />{" "}{tr("Add provider")}</button>
      {open && <ProviderModal open onClose={() => setOpen(false)} provider={null} />}
    </>
  );
}

function ProviderModal({ open, onClose, provider }: { open: boolean; onClose: () => void; provider: ProviderView | null }) {
  const tr = useTr();
  const [state, action] = useActionState(saveProviderAction.bind(null, provider?.id ?? null), null);
  const [form, setForm] = useState({
    id: provider?.id ?? "", name: provider?.name ?? "", protocol: provider?.protocol ?? ("openai" as AiProtocol), baseUrl: provider?.baseUrl ?? "",
    defaultModel: provider?.defaultModel ?? "", apiKey: "", clearKey: false, enabled: provider?.enabled ?? false,
  });
  const [models, setModels] = useState<string[]>([]);
  const [modelResult, setModelResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [loading, start] = useTransition();
  useRefreshOnOk(state, onClose);
  const set = <K extends keyof typeof form>(k: K, v: (typeof form)[K]) => setForm((f) => ({ ...f, [k]: v }));
  const listId = `models-${provider?.id ?? "new"}`;

  return (
    <Modal open={open} onClose={onClose} title={provider ? tr("Edit {0}", provider.name) : tr("Add AI provider")} description={tr("Keys are encrypted before they are stored and are never shown again.")} wide>
      <form action={action} className="space-y-4">
        {!provider && (<div>
            <span className="label">{tr("Quick start")}</span>
            <div className="flex flex-wrap gap-1.5">
              {PRESETS.map((pr) => (
                <button type="button" key={pr.id} onClick={() => setForm((f) => ({ ...f, id: pr.id, name: pr.name, protocol: pr.protocol, baseUrl: pr.baseUrl }))}
                  className="rounded-full border border-slate-200 px-2.5 py-1 text-xs text-slate-600 hover:border-brand-300 hover:text-brand-700">{tr(pr.label)}</button>
              ))}
            </div>
          </div>)}
        <div className="grid gap-4 sm:grid-cols-2">
          <label><span className="label">{tr("Name")}</span><input name="name" value={form.name} onChange={(e) => set("name", e.target.value)} required maxLength={80} className="input" placeholder={tr("e.g. OpenAI")} /></label>
          <label>
            <span className="label">{tr("Identifier")}</span>
            <input name="id" value={form.id} onChange={(e) => set("id", e.target.value.toLowerCase())} disabled={Boolean(provider)} required pattern="[a-z0-9][a-z0-9_\-]{1,39}" className="input font-mono" placeholder={tr("e.g. openai")} />
            {!provider && <span className="hint">{tr("Lowercase, cannot be changed later.")}</span>}
          </label>
          <label>
            <span className="label">{tr("Protocol")}</span>
            <select name="protocol" value={form.protocol} onChange={(e) => set("protocol", e.target.value as AiProtocol)} className="input">
              <option value="anthropic">{tr("Anthropic API (Claude)")}</option>
              <option value="openai">{tr("OpenAI-compatible (OpenAI, Gemini, Azure, Groq, Mistral…)")}</option>
            </select>
          </label>
          <label>
            <span className="label">{tr("Base URL")}</span>
            <input name="baseUrl" type="url" value={form.baseUrl} onChange={(e) => set("baseUrl", e.target.value)} className="input" placeholder={form.protocol === "anthropic" ? tr("Default (api.anthropic.com)") : "https://…/v1"} />
            <span className="hint">{tr("Leave blank for the protocol's default endpoint.")}</span>
          </label>
          <label className="sm:col-span-2">
            <span className="label">{tr("API key")}</span>
            <input name="apiKey" type="password" autoComplete="new-password" value={form.apiKey} onChange={(e) => set("apiKey", e.target.value)} className="input font-mono"
              placeholder={provider?.hasKey ? tr("Stored (••••{0}) — leave blank to keep it", provider.keyHint ?? "") : tr("Paste the provider's API key")} />
            {provider?.hasKey && (<label className="mt-1.5 flex items-center gap-2 text-xs text-slate-600">
                <input type="checkbox" name="clearKey" checked={form.clearKey} onChange={(e) => set("clearKey", e.target.checked)} />{" "}{tr("Remove the stored key")}
              </label>)}
          </label>
          <div className="sm:col-span-2">
            <span className="label">{tr("Default model")}</span>
            <div className="flex gap-2">
              <input name="defaultModel" list={listId} value={form.defaultModel} onChange={(e) => set("defaultModel", e.target.value)} maxLength={120} className="input font-mono" placeholder={tr("Model id used when an agent doesn't name one")} />
              {provider && (<button type="button" className="btn-secondary shrink-0" disabled={loading} onClick={() => start(async () => {
                  const r = await testProviderAction(provider.id);
                  setModels(r.models ?? []);
                  setModelResult(r);
                })}>
                  {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}{" "}{tr("Load models")}
                </button>)}
            </div>
            <datalist id={listId}>{models.map((m) => <option key={m} value={m} />)}</datalist>
            <span className="hint">{provider ? tr("Load models lists what the stored key can use.") : tr("Save the provider with its key, then use Load models to pick from the live list.")}</span>
            <ResultLine result={modelResult} />
          </div>
        </div>
        <Toggle name="enabled" checked={form.enabled} onChange={(v) => set("enabled", v)} label={tr("Enabled")} hint={tr("Agents can only run on enabled providers.")} />
        <FormMessage state={state} />
        <div className="flex justify-end gap-2 border-t border-slate-100 pt-4">
          <button type="button" className="btn-secondary" onClick={onClose}>{tr("Cancel")}</button>
          <SubmitButton pendingText={tr("Saving…")}>{tr("Save provider")}</SubmitButton>
        </div>
      </form>
    </Modal>
  );
}

// ============================================================================================ agents
export function AgentCard({ a, providers }: { a: AgentView; providers: ProviderView[] }) {
  const tr = useTr();
  const router = useRouter();
  const [edit, setEdit] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [pending, start] = useTransition();
  const provider = providers.find((p) => p.id === a.providerId);
  const model = a.model || provider?.defaultModel;
  return (
    <div className="card flex flex-col p-4">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-2"><Bot className={cn("h-4 w-4 shrink-0", a.enabled ? "text-brand-600" : "text-slate-400")} /><h3 className="truncate text-sm font-semibold text-slate-900">{a.name}</h3></div>
          <p className="mt-0.5 font-mono text-[11px] text-slate-400">{a.key}</p>
        </div>
        <span className={cn("shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium", a.enabled ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-500")}>{a.enabled ? tr("Enabled") : tr("Disabled")}</span>
      </div>
      {a.description && <p className="mt-2 text-xs text-slate-600">{a.description}</p>}
      <div className="mt-3 flex flex-wrap gap-1.5 text-[11px]">
        <span className={cn("rounded-md px-2 py-0.5", provider?.enabled ? "bg-brand-50 text-brand-700" : "bg-amber-50 text-amber-700")}>{provider?.name ?? tr("Missing provider")}{provider && !provider.enabled ? tr(" (disabled)") : ""}</span>
        <span className="rounded-md bg-slate-100 px-2 py-0.5 font-mono text-slate-700">{model ?? "no model"}{!a.model && model ? " · default" : ""}</span>
        <span className="rounded-md bg-slate-100 px-2 py-0.5 text-slate-600">{tr("max {0} tokens", a.maxTokens.toLocaleString("en-US"))}</span>
        <span className="rounded-md bg-amber-50 px-2 py-0.5 text-amber-800">{a.creditCost === 0 ? tr("no credits") : tr("{0} credit{1} / use", a.creditCost, a.creditCost === 1 ? "" : "s")}</span>
        {a.reasoningEffort && <span className="rounded-md bg-slate-100 px-2 py-0.5 text-slate-600">{tr("effort {0}", a.reasoningEffort)}</span>}
        {a.temperature != null && <span className="rounded-md bg-slate-100 px-2 py-0.5 text-slate-600">{tr("temperature {0}", a.temperature)}</span>}
      </div>
      {a.usedBy && <p className="mt-2 text-[11px] text-slate-500">{tr("Used by: {0}", a.usedBy)}</p>}
      <ResultLine result={result} />
      <div className="mt-auto flex gap-1.5 pt-4">
        <button className="btn-secondary btn-sm" disabled={pending} onClick={() => start(async () => setResult(await testAgentAction(a.key)))}>
          {pending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}{" "}{tr("Test")}
        </button>
        <button className="btn-secondary btn-sm" onClick={() => setEdit(true)}><Pencil className="h-3.5 w-3.5" />{" "}{tr("Edit")}</button>
        {!a.required && (<button className="btn-icon ml-auto text-slate-400 hover:text-red-600" aria-label={tr("Delete {0}", a.name)} disabled={pending}
            onClick={async () => {
              if (!(await confirmDialog({ title: tr("Delete the agent “{0}”?", a.name), confirmLabel: tr("Delete agent"), danger: true }))) return;
              start(async () => {
                const r = await deleteAgentAction(a.key);
                setResult(r?.error ? { ok: false, message: r.error } : null);
                router.refresh();
              });
            }}>
            <Trash2 className="h-4 w-4" />
          </button>)}
      </div>
      {edit && <AgentModal open onClose={() => setEdit(false)} agent={a} providers={providers} />}
    </div>
  );
}

export function NewAgentButton({ providers }: { providers: ProviderView[] }) {
  const tr = useTr();
  const [open, setOpen] = useState(false);
  return (
    <>
      <button className="btn-secondary btn-sm shrink-0" onClick={() => setOpen(true)}><Plus className="h-3.5 w-3.5" />{" "}{tr("Add agent")}</button>
      {open && <AgentModal open onClose={() => setOpen(false)} agent={null} providers={providers} />}
    </>
  );
}

function AgentModal({ open, onClose, agent, providers }: { open: boolean; onClose: () => void; agent: AgentView | null; providers: ProviderView[] }) {
  const tr = useTr();
  const [state, action] = useActionState(saveAgentAction.bind(null, agent?.key ?? null), null);
  const [form, setForm] = useState({
    key: agent?.key ?? "", name: agent?.name ?? "", description: agent?.description ?? "", providerId: agent?.providerId ?? providers[0]?.id ?? "",
    model: agent?.model ?? "", systemPrompt: agent?.systemPrompt ?? "", maxTokens: String(agent?.maxTokens ?? 16000),
    temperature: agent?.temperature == null ? "" : String(agent.temperature), reasoningEffort: agent?.reasoningEffort ?? "", enabled: agent?.enabled ?? true,
    creditCost: String(agent?.creditCost ?? 1),
  });
  const [models, setModels] = useState<string[]>([]);
  const [modelResult, setModelResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [loading, start] = useTransition();
  useRefreshOnOk(state, onClose);
  const set = <K extends keyof typeof form>(k: K, v: (typeof form)[K]) => setForm((f) => ({ ...f, [k]: v }));
  const provider = providers.find((p) => p.id === form.providerId);
  const listId = `agent-models-${agent?.key ?? "new"}`;

  return (
    <Modal open={open} onClose={onClose} title={agent ? tr("Edit agent · {0}", agent.name) : tr("Add agent")} description={tr("The provider, model and instructions this AI task runs with.")} wide>
      <form action={action} className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <label><span className="label">{tr("Name")}</span><input name="name" value={form.name} onChange={(e) => set("name", e.target.value)} required maxLength={80} className="input" /></label>
          <label>
            <span className="label">{tr("Key")}</span>
            <input name="key" value={form.key} onChange={(e) => set("key", e.target.value.toLowerCase())} disabled={Boolean(agent)} required pattern="[a-z0-9][a-z0-9\-]{1,59}" className="input font-mono" placeholder={tr("e.g. email-writer")} />
            {agent?.required && <span className="hint">{tr("Used by the application — can be disabled, not deleted.")}</span>}
          </label>
          <label className="sm:col-span-2"><span className="label">{tr("Description")}</span><input name="description" value={form.description} onChange={(e) => set("description", e.target.value)} maxLength={300} className="input" /></label>
          <label>
            <span className="label">{tr("Provider")}</span>
            <select name="providerId" value={form.providerId} onChange={(e) => { set("providerId", e.target.value); setModels([]); setModelResult(null); }} className="input" required>
              {providers.map((p) => <option key={p.id} value={p.id}>{p.name}{p.enabled ? "" : tr(" (disabled)")}</option>)}
            </select>
          </label>
          <div>
            <span className="label">{tr("Model")}</span>
            <div className="flex gap-2">
              <input name="model" list={listId} value={form.model} onChange={(e) => set("model", e.target.value)} maxLength={120} className="input font-mono" placeholder={provider?.defaultModel ? tr("Default: {0}", provider.defaultModel) : tr("Model id")} />
              <button type="button" className="btn-secondary shrink-0 px-2.5" title={tr("Load models from the provider")} aria-label={tr("Load models")} disabled={loading || !provider}
                onClick={() => start(async () => { const r = await testProviderAction(form.providerId); setModels(r.models ?? []); setModelResult(r); })}>
                {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
              </button>
            </div>
            <datalist id={listId}>{models.map((m) => <option key={m} value={m} />)}</datalist>
            <ResultLine result={modelResult} />
          </div>
          <label className="sm:col-span-2">
            <span className="label">{tr("Instructions (system prompt)")}</span>
            <textarea name="systemPrompt" value={form.systemPrompt} onChange={(e) => set("systemPrompt", e.target.value)} required minLength={10} maxLength={20000} rows={10} className="input font-mono text-xs leading-relaxed" />
            <span className="hint">{tr("Variables filled in at run time: [[fonts]], [[placeholders]].")}</span>
          </label>
          <label>
            <span className="label">{tr("Max output tokens")}</span>
            <input name="maxTokens" type="number" min={256} max={128000} value={form.maxTokens} onChange={(e) => set("maxTokens", e.target.value)} className="input" required />
          </label>
          <label>
            <span className="label">{tr("Reasoning effort")}</span>
            <select name="reasoningEffort" value={form.reasoningEffort} onChange={(e) => set("reasoningEffort", e.target.value)} className="input">
              <option value="">{tr("Model default")}</option>
              {["low", "medium", "high", "xhigh", "max"].map((v) => <option key={v} value={v}>{tr(v)}</option>)}
            </select>
            <span className="hint">{tr("Sent only when set; supported values depend on the model.")}</span>
          </label>
          <label>
            <span className="label">{tr("Credits per use")}</span>
            <input name="creditCost" type="number" min={0} max={1000} value={form.creditCost} onChange={(e) => set("creditCost", e.target.value)} className="input" required />
            <span className="hint">{tr("Taken from the organization's monthly AI credits. 0 = free (platform cost).")}</span>
          </label>
          <label>
            <span className="label">{tr("Temperature")}</span>
            <input name="temperature" type="number" step="0.05" min={0} max={2} value={form.temperature} onChange={(e) => set("temperature", e.target.value)} className="input" placeholder={tr("Model default")} />
            <span className="hint">{tr("Leave blank for models that don't accept it (e.g. current Claude models).")}</span>
          </label>
        </div>
        <Toggle name="enabled" checked={form.enabled} onChange={(v) => set("enabled", v)} label={tr("Enabled")} hint={tr("Disabled agents hide the features that use them.")} />
        <FormMessage state={state} />
        <div className="flex justify-end gap-2 border-t border-slate-100 pt-4">
          <button type="button" className="btn-secondary" onClick={onClose}>{tr("Cancel")}</button>
          <SubmitButton pendingText={tr("Saving…")}>{tr("Save agent")}</SubmitButton>
        </div>
      </form>
    </Modal>
  );
}
