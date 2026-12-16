"use server";

import { revalidatePath } from "next/cache";
import { assertOrgPermission } from "@/lib/auth/session";
import { getDb, mutate } from "@/lib/db/store";
import { newId, randomCode, randomToken, sha256 } from "@/lib/crypto";
import { actorContext, recordAudit } from "@/lib/services/audit";
import { hasFeature } from "@/lib/services/plans";
import { retryWebhookDelivery } from "@/lib/services/webhooks";
import { WEBHOOK_EVENTS, type ApiScope, type WebhookEvent } from "@/lib/types";
import type { ActionState } from "@/components/ui/client";

const SCOPES: ApiScope[] = ["verify:read", "certificates:read", "certificates:write"];

export async function createApiKeyAction(_: ActionState, form: FormData): Promise<ActionState> {
  let s;
  try {
    s = await assertOrgPermission("api.manage");
  } catch (e) {
    return { error: (e as Error).message };
  }
  if (!hasFeature(await getDb(), s.org, "api")) return { error: "API access requires the Business plan." };
  const name = String(form.get("name") ?? "").trim().slice(0, 80);
  const scopes = form.getAll("scopes").map(String).filter((x): x is ApiScope => SCOPES.includes(x as ApiScope));
  if (name.length < 2) return { error: "Give the key a descriptive name." };
  if (!scopes.length) return { error: "Select at least one scope." };
  const key = `avk_live_${randomToken(24)}`;
  const ctx = await actorContext(s.user);
  await mutate((d) => {
    const k = { id: newId("key"), organizationId: s.org.id, name, prefix: key.slice(0, 16), keyHash: sha256(key), scopes, createdBy: s.user.id, createdAt: new Date().toISOString(), lastUsedAt: null, revokedAt: null, requestCount: 0 };
    d.apiKeys.push(k);
    recordAudit(d, ctx, { action: "apikey.created", entityType: "api_key", entityId: k.id, newValue: { name, scopes, prefix: k.prefix } });
  });
  revalidatePath("/app/developers");
  return { ok: true, message: "API key created. Copy it now — it won't be shown again.", data: { key } };
}

export async function revokeApiKeyAction(id: string) {
  const s = await assertOrgPermission("api.manage");
  const ctx = await actorContext(s.user);
  await mutate((d) => {
    const k = d.apiKeys.find((x) => x.id === id && x.organizationId === s.org.id);
    if (!k || k.revokedAt) return;
    k.revokedAt = new Date().toISOString();
    recordAudit(d, ctx, { action: "apikey.revoked", entityType: "api_key", entityId: id, previousValue: { name: k.name, prefix: k.prefix, scopes: k.scopes, status: "active" }, newValue: { name: k.name, prefix: k.prefix, scopes: k.scopes, status: "revoked", revokedAt: k.revokedAt } });
  });
  revalidatePath("/app/developers");
}

export async function createWebhookAction(_: ActionState, form: FormData): Promise<ActionState> {
  let s;
  try {
    s = await assertOrgPermission("api.manage");
  } catch (e) {
    return { error: (e as Error).message };
  }
  if (!hasFeature(await getDb(), s.org, "webhooks")) return { error: "Webhooks require the Business plan." };
  const url = String(form.get("url") ?? "").trim();
  const events = form.getAll("events").map(String).filter((e): e is WebhookEvent => (WEBHOOK_EVENTS as readonly string[]).includes(e));
  try {
    const u = new URL(url);
    if (u.protocol !== "https:" && process.env.NODE_ENV === "production") return { error: "Webhook URLs must use HTTPS." };
    if (/^(localhost|127\.|10\.|192\.168\.|169\.254\.)/.test(u.hostname) && process.env.NODE_ENV === "production") return { error: "Private network addresses are not allowed." };
  } catch {
    return { error: "Enter a valid URL." };
  }
  if (!events.length) return { error: "Select at least one event." };
  const secret = `whsec_${randomCode(32)}`;
  const ctx = await actorContext(s.user);
  await mutate((d) => {
    const w = { id: newId("whk"), organizationId: s.org.id, url, events, secret, active: true, createdAt: new Date().toISOString(), lastDeliveryAt: null, failureCount: 0 };
    d.webhooks.push(w);
    recordAudit(d, ctx, { action: "webhook.created", entityType: "webhook", entityId: w.id, newValue: { url, events, active: true } });
  });
  revalidatePath("/app/developers");
  return { ok: true, message: "Webhook endpoint added.", data: { secret } };
}

export async function toggleWebhookAction(id: string) {
  const s = await assertOrgPermission("api.manage");
  const ctx = await actorContext(s.user);
  await mutate((d) => {
    const w = d.webhooks.find((x) => x.id === id && x.organizationId === s.org.id);
    if (!w) return;
    w.active = !w.active;
    recordAudit(d, ctx, { action: "webhook.updated", entityType: "webhook", entityId: id, previousValue: { url: w.url, events: w.events, active: !w.active }, newValue: { url: w.url, events: w.events, active: w.active } });
  });
  revalidatePath("/app/developers");
}

export async function deleteWebhookAction(id: string) {
  const s = await assertOrgPermission("api.manage");
  const ctx = await actorContext(s.user);
  await mutate((d) => {
    const i = d.webhooks.findIndex((x) => x.id === id && x.organizationId === s.org.id);
    if (i < 0) return;
    const [w] = d.webhooks.splice(i, 1);
    recordAudit(d, ctx, { action: "webhook.deleted", entityType: "webhook", entityId: id, previousValue: { url: w.url, events: w.events, active: w.active } });
  });
  revalidatePath("/app/developers");
}

export async function retryWebhookDeliveryAction(form: FormData) {
  const s = await assertOrgPermission("api.manage");
  await retryWebhookDelivery(s.org.id, String(form.get("id") ?? ""));
  revalidatePath("/app/developers");
}
