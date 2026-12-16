import crypto from "node:crypto";
import { getDb, mutate } from "@/lib/db/store";
import { newId } from "@/lib/crypto";
import type { Webhook, WebhookDelivery, WebhookEvent } from "@/lib/types";
import { cancelDelivery, claimDueDeliveries, deliveryById, saveDelivery } from "@/lib/db/logs";
import { hasFeature } from "./plans";

/**
 * Outbound webhooks. Payloads are signed:
 *   x-aiveera-signature: t=<unix>,v1=<hex hmac_sha256(secret, `${t}.${body}`)>
 * A failed delivery is retried at 1 minute, 5 minutes, 30 minutes, and 2 hours.
 */

const RETRY_DELAYS_MS = [60_000, 5 * 60_000, 30 * 60_000, 2 * 60 * 60_000];

export function nextRetryAt(attempt: number): string | null {
  const delay = RETRY_DELAYS_MS[attempt - 1];
  if (delay == null) return null;
  return new Date(Date.now() + delay).toISOString();
}

async function postHook(hook: Pick<Webhook, "url" | "secret">, event: string, body: string) {
  const t = Math.floor(Date.now() / 1000);
  const sig = crypto.createHmac("sha256", hook.secret).update(`${t}.${body}`).digest("hex");
  const started = Date.now();
  let statusCode: number | null = null;
  let error: string | null = null;
  try {
    const res = await fetch(hook.url, {
      method: "POST",
      headers: { "content-type": "application/json", "x-aiveera-event": event, "x-aiveera-signature": `t=${t},v1=${sig}` },
      body,
      signal: AbortSignal.timeout(5000),
    });
    statusCode = res.status;
    if (!res.ok) error = `HTTP ${res.status}`;
  } catch (e) {
    error = (e as Error).message;
  }
  return { statusCode, error, durationMs: Date.now() - started };
}

async function recordDelivery(
  hook: Pick<Webhook, "id" | "url" | "secret">,
  organizationId: string,
  event: WebhookEvent,
  body: string,
  attempt: number,
  previous: Pick<WebhookDelivery, "id" | "createdAt"> | null,
) {
  const result = await postHook(hook, event, body);
  await mutate((d) => {
    const webhook = d.webhooks.find((item) => item.id === hook.id);
    if (!webhook) return;
    webhook.lastDeliveryAt = new Date().toISOString();
    webhook.failureCount = result.error ? webhook.failureCount + 1 : 0;
  });
  await saveDelivery({
    id: previous?.id ?? newId("whd"), webhookId: hook.id, organizationId, event, statusCode: result.statusCode, success: !result.error, durationMs: result.durationMs,
    error: result.error, payload: body, attempt, nextRetryAt: result.error ? nextRetryAt(attempt) : null, createdAt: previous?.createdAt ?? new Date().toISOString(),
  });
}

export async function dispatchWebhook(organizationId: string, event: WebhookEvent, data: Record<string, unknown>) {
  const db = await getDb();
  const org = db.organizations.find((item) => item.id === organizationId);
  if (!org || !hasFeature(db, org, "webhooks")) return;
  const hooks = db.webhooks.filter((webhook) => webhook.organizationId === organizationId && webhook.active && webhook.events.includes(event));
  if (!hooks.length) return;
  const body = JSON.stringify({ id: newId("evt"), type: event, createdAt: new Date().toISOString(), data });
  for (const hook of hooks) void recordDelivery(hook, organizationId, event, body, 1, null).catch((e: Error) => console.error("[webhooks]", e.message));
}

export async function retryDueWebhooks(limit = 20) {
  const db = await getDb();
  const due = await claimDueDeliveries(limit);
  let retried = 0;
  for (const delivery of due) {
    const hook = db.webhooks.find((webhook) => webhook.id === delivery.webhookId && webhook.active);
    if (!hook) {
      await cancelDelivery(delivery.id);
      continue;
    }
    await recordDelivery(hook, delivery.organizationId, delivery.event, delivery.payload, (delivery.attempt ?? 1) + 1, delivery);
    retried++;
  }
  return retried;
}

export async function retryWebhookDelivery(organizationId: string, deliveryId: string) {
  const db = await getDb();
  const delivery = await deliveryById(organizationId, deliveryId);
  if (!delivery || !delivery.payload) throw new Error("That delivery cannot be retried.");
  const hook = db.webhooks.find((webhook) => webhook.id === delivery.webhookId && webhook.organizationId === organizationId);
  if (!hook) throw new Error("The webhook endpoint no longer exists.");
  await recordDelivery(hook, delivery.organizationId, delivery.event, delivery.payload, (delivery.attempt ?? 1) + 1, delivery);
}
