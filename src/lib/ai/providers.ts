import Anthropic from "@anthropic-ai/sdk";
import OpenAI from "openai";
import type { AiProvider, AiReasoningEffort } from "@/lib/types";

/**
 * Provider adapters. Every AI platform is reached through one of two wire protocols:
 *  - "anthropic": the Anthropic Messages API (official SDK)
 *  - "openai":    the OpenAI Chat Completions API (official SDK) — also spoken by Google Gemini,
 *                 Azure OpenAI, Groq, Mistral, OpenRouter, DeepSeek, Ollama and others via base_url.
 * Features never talk to a provider directly; they run an agent (see agents.ts).
 */

/** Message content: plain text, or text and images (for models that accept images). */
export type ContentPart =
  /** cache: mark the end of a large, stable prefix (e.g. a catalog) for prompt caching */
  | { type: "text"; text: string; cache?: boolean }
  | { type: "image"; mediaType: "image/png" | "image/jpeg" | "image/webp"; data: string /* base64, no data: prefix */ };

export interface ChatTurn {
  role: "user" | "assistant";
  content: string | ContentPart[];
}

const parts = (content: ChatTurn["content"]): ContentPart[] => (typeof content === "string" ? [{ type: "text", text: content }] : content);
const hasImages = (messages: ChatTurn[]) => messages.some((m) => typeof m.content !== "string" && m.content.some((p) => p.type === "image"));

export interface CompletionRequest {
  model: string;
  system: string;
  messages: ChatTurn[];
  maxTokens: number;
  temperature: number | null;
  reasoningEffort: AiReasoningEffort | null;
  /** ask for a JSON object reply where the provider supports it */
  json: boolean;
  /** aborts the provider request (e.g. the user pressed Cancel) */
  signal?: AbortSignal;
}

export interface CompletionResult {
  text: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
  /** input tokens read from the provider's prompt cache (billed at a reduced rate) */
  cacheReadTokens?: number;
  /** input tokens written to the prompt cache (Anthropic bills these at a premium) */
  cacheWriteTokens?: number;
}

/** A provider error with a message that is safe to show to users (never contains the key). */
export class AiError extends Error {
  constructor(message: string, readonly code: "not_configured" | "auth" | "rate_limit" | "bad_request" | "refused" | "unavailable" | "invalid_output" | "limit" | "cancelled") {
    super(message);
    this.name = "AiError";
  }
}

const TIMEOUT_MS = 180_000;

function anthropicClient(provider: AiProvider, apiKey: string) {
  return new Anthropic({ apiKey, baseURL: provider.baseUrl || undefined, timeout: TIMEOUT_MS, maxRetries: 2 });
}

function openaiClient(provider: AiProvider, apiKey: string | null) {
  // local servers such as Ollama accept any key
  return new OpenAI({ apiKey: apiKey || "not-required", baseURL: provider.baseUrl || undefined, timeout: TIMEOUT_MS, maxRetries: 2 });
}

function normalizeError(error: unknown, providerName: string): AiError {
  if (error instanceof AiError) return error;
  if (error instanceof Anthropic.APIUserAbortError || error instanceof OpenAI.APIUserAbortError || (error as Error)?.name === "AbortError") {
    return new AiError("Cancelled.", "cancelled");
  }
  const status = (error as { status?: number })?.status;
  const detail = (error as Error)?.message?.replace(/\s+/g, " ").slice(0, 240) ?? "";
  if (status === 401 || status === 403) return new AiError(`${providerName} rejected the API key. Check it in Admin → AI configuration.`, "auth");
  if (status === 429) return new AiError(`${providerName} is rate limiting requests. Try again in a moment.`, "rate_limit");
  if (status === 400 || status === 404 || status === 422) return new AiError(`${providerName} could not process the request: ${detail}`, "bad_request");
  if (error instanceof Anthropic.APIConnectionError || error instanceof OpenAI.APIConnectionError) return new AiError(`Could not reach ${providerName}. Check the base URL and network.`, "unavailable");
  return new AiError(`${providerName} failed: ${detail || "unknown error"}`, "unavailable");
}

async function anthropicComplete(provider: AiProvider, apiKey: string, req: CompletionRequest): Promise<CompletionResult> {
  const client = anthropicClient(provider, apiKey);
  // streamed so large max_tokens values never hit HTTP timeouts
  const stream = client.messages.stream({
    model: req.model,
    max_tokens: req.maxTokens,
    // the agent instructions are identical across requests: cache them (ignored below the model's minimum size)
    system: [{ type: "text", text: req.system, cache_control: { type: "ephemeral" } }],
    messages: req.messages.map((m): Anthropic.MessageParam => ({
      role: m.role,
      content: typeof m.content === "string" ? m.content : m.content.map((p): Anthropic.ContentBlockParam => p.type === "text"
        ? { type: "text", text: p.text, ...(p.cache ? { cache_control: { type: "ephemeral" as const } } : {}) }
        : { type: "image", source: { type: "base64", media_type: p.mediaType, data: p.data } }),
    })),
    ...(req.temperature != null ? { temperature: req.temperature } : {}),
    ...(req.reasoningEffort ? { output_config: { effort: req.reasoningEffort } } : {}),
  }, { signal: req.signal });
  const message = await stream.finalMessage();
  if (message.stop_reason === "refusal") throw new AiError("The model declined this request. Try rephrasing it.", "refused");
  if (message.stop_reason === "max_tokens") throw new AiError("The reply was cut off. Increase the agent's max tokens in Admin → AI configuration.", "invalid_output");
  const text = message.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("");
  return {
    text, model: message.model, inputTokens: message.usage.input_tokens, outputTokens: message.usage.output_tokens,
    cacheReadTokens: message.usage.cache_read_input_tokens ?? 0, cacheWriteTokens: message.usage.cache_creation_input_tokens ?? 0,
  };
}

async function openaiComplete(provider: AiProvider, apiKey: string | null, req: CompletionRequest): Promise<CompletionResult> {
  const client = openaiClient(provider, apiKey);
  const messages: OpenAI.Chat.ChatCompletionMessageParam[] = [
    { role: "system", content: req.system },
    ...req.messages.map((m): OpenAI.Chat.ChatCompletionMessageParam => m.role === "assistant"
      ? { role: "assistant", content: parts(m.content).flatMap((p) => (p.type === "text" ? [p.text] : [])).join("\n") }
      : {
          role: "user",
          content: typeof m.content === "string" ? m.content : m.content.map((p): OpenAI.Chat.ChatCompletionContentPart => p.type === "text"
            ? { type: "text", text: p.text }
            : { type: "image_url", image_url: { url: `data:${p.mediaType};base64,${p.data}`, detail: "high" } }),
        }),
  ];
  const full: OpenAI.Chat.ChatCompletionCreateParamsNonStreaming = {
    model: req.model,
    messages,
    max_completion_tokens: req.maxTokens,
    ...(req.temperature != null ? { temperature: req.temperature } : {}),
    ...(req.reasoningEffort ? { reasoning_effort: req.reasoningEffort as OpenAI.ReasoningEffort } : {}),
    ...(req.json ? { response_format: { type: "json_object" as const } } : {}),
  };
  let completion: OpenAI.Chat.ChatCompletion;
  try {
    completion = await client.chat.completions.create(full, { signal: req.signal });
  } catch (error) {
    if (!(error instanceof OpenAI.BadRequestError)) throw error;
    // compatible APIs differ in optional parameters — retry with the most widely supported form
    completion = await client.chat.completions.create({
      model: req.model,
      messages,
      max_tokens: req.maxTokens,
      ...(req.temperature != null ? { temperature: req.temperature } : {}),
    }, { signal: req.signal });
  }
  const choice = completion.choices[0];
  if (!choice) throw new AiError(`${provider.name} returned no answer.`, "invalid_output");
  if (choice.finish_reason === "length") throw new AiError("The reply was cut off. Increase the agent's max tokens in Admin → AI configuration.", "invalid_output");
  if (choice.finish_reason === "content_filter" || choice.message.refusal) throw new AiError("The model declined this request. Try rephrasing it.", "refused");
  return {
    text: choice.message.content ?? "",
    model: completion.model,
    // OpenAI-compatible APIs cache long, stable prefixes automatically and report the cached part separately
    inputTokens: (completion.usage?.prompt_tokens ?? 0) - (completion.usage?.prompt_tokens_details?.cached_tokens ?? 0),
    outputTokens: completion.usage?.completion_tokens ?? 0,
    cacheReadTokens: completion.usage?.prompt_tokens_details?.cached_tokens ?? 0,
  };
}

export async function complete(provider: AiProvider, apiKey: string | null, req: CompletionRequest): Promise<CompletionResult> {
  const withImages = hasImages(req.messages);
  try {
    if (provider.protocol === "anthropic") {
      if (!apiKey) throw new AiError(`${provider.name} has no API key.`, "not_configured");
      return await anthropicComplete(provider, apiKey, req);
    }
    return await openaiComplete(provider, apiKey, req);
  } catch (error) {
    const normalized = normalizeError(error, provider.name);
    if (withImages && normalized.code === "bad_request") {
      throw new AiError(`${provider.name} could not read the image. Make sure the agent uses a model that accepts images (Admin → AI configuration). ${normalized.message}`, "bad_request");
    }
    throw normalized;
  }
}

/** Lists the model ids the provider offers to this key (used by the admin model picker and connection test). */
export async function listModels(provider: AiProvider, apiKey: string | null): Promise<string[]> {
  const ids: string[] = [];
  try {
    if (provider.protocol === "anthropic") {
      if (!apiKey) throw new AiError(`${provider.name} has no API key.`, "not_configured");
      for await (const model of anthropicClient(provider, apiKey).models.list()) {
        ids.push(model.id);
        if (ids.length >= 300) break;
      }
    } else {
      for await (const model of openaiClient(provider, apiKey).models.list()) {
        ids.push(model.id.replace(/^models\//, ""));
        if (ids.length >= 300) break;
      }
    }
  } catch (error) {
    throw normalizeError(error, provider.name);
  }
  return [...new Set(ids)].sort();
}

/** Extracts the JSON object from a model reply (tolerates code fences or a sentence around it). */
export function parseJsonReply<T = unknown>(text: string): T {
  const cleaned = text.replace(/```(?:json)?/gi, "").trim();
  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  if (start === -1 || end <= start) throw new AiError("The model did not return a usable answer. Try again.", "invalid_output");
  try {
    return JSON.parse(cleaned.slice(start, end + 1)) as T;
  } catch {
    throw new AiError("The model returned malformed JSON. Try again.", "invalid_output");
  }
}
