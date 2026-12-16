import { NextResponse, type NextRequest } from "next/server";
import { getDb, mutate } from "@/lib/db/store";
import { sha256 } from "@/lib/crypto";
import { clientInfoFromHeaders, rateLimit } from "@/lib/security";
import { hasFeature } from "@/lib/services/plans";
import type { ActorContext } from "@/lib/services/audit";
import type { ApiKey, ApiScope, Organization } from "@/lib/types";

export function apiError(status: number, code: string, message: string, extraHeaders?: Record<string, string>) {
  return NextResponse.json({ error: { code, message } }, { status, headers: extraHeaders });
}

export type ApiAuth = { key: ApiKey; org: Organization } | null;

/**
 * Actor for writes made with an API key. Records point at the person who created the key (their users row satisfies
 * the created_by / issued_by / audit user_id foreign keys); the display name says the change came through the key.
 */
export function apiActor(auth: NonNullable<ApiAuth>, client: { ipAnonymized: string; userAgent: string } | undefined): ActorContext {
  return {
    user: { id: auth.key.createdBy, name: `API key ${auth.key.name}` },
    organizationId: auth.org.id,
    client: client ? { ipAnonymized: client.ipAnonymized, userAgent: client.userAgent } : null,
  };
}

/** Bearer API key authentication. Keys are stored hashed (SHA-256) and scoped. */
export async function authenticate(req: NextRequest): Promise<{ auth: ApiAuth; error?: NextResponse }> {
  const header = req.headers.get("authorization") ?? "";
  const token = header.startsWith("Bearer ") ? header.slice(7).trim() : req.headers.get("x-api-key")?.trim();
  if (!token) return { auth: null };
  const db = await getDb();
  const hash = sha256(token);
  const key = db.apiKeys.find((k) => k.keyHash === hash);
  if (!key || key.revokedAt) return { auth: null, error: apiError(401, "invalid_api_key", "The API key is invalid or has been revoked.") };
  const org = db.organizations.find((o) => o.id === key.organizationId);
  if (!org || org.verificationStatus === "suspended") return { auth: null, error: apiError(403, "organization_suspended", "The organization for this key is suspended.") };
  if (!hasFeature(db, org, "api")) return { auth: null, error: apiError(403, "plan_required", "API access requires the Business plan or higher.") };
  await mutate((d) => {
    const k = d.apiKeys.find((x) => x.id === key.id);
    if (k) {
      k.lastUsedAt = new Date().toISOString();
      k.requestCount++;
    }
  });
  return { auth: { key, org } };
}

export async function beginApi(req: NextRequest, scope: ApiScope) {
  const { auth, error } = await authenticate(req);
  if (error) return { error };
  const denied = requireScope(auth, scope);
  if (denied) return { error: denied };
  const rl = await applyRateLimit(req, auth);
  if (rl.error) return { error: rl.error };
  return { auth: auth!, headers: rl.headers };
}

export function requireScope(auth: ApiAuth, scope: ApiScope) {
  if (!auth) return apiError(401, "unauthorized", "Provide an API key via 'Authorization: Bearer <key>'.");
  if (!auth.key.scopes.includes(scope)) return apiError(403, "insufficient_scope", `This key lacks the '${scope}' scope.`);
  return null;
}

/** Rate limit: authenticated keys get the platform API limit; anonymous callers a lower per-IP limit. */
export async function applyRateLimit(req: NextRequest, auth: ApiAuth) {
  const db = await getDb();
  const client = clientInfoFromHeaders(req.headers);
  const limit = auth ? db.settings.apiRateLimitPerMinute : Math.max(10, Math.floor(db.settings.verifyRateLimitPerMinute / 2));
  const rl = await rateLimit(auth ? `api:key:${auth.key.id}` : `api:ip:${client.ip}`, limit);
  const headers = { "x-ratelimit-limit": String(rl.limit), "x-ratelimit-remaining": String(rl.remaining), "x-ratelimit-reset": String(rl.resetSeconds) };
  if (!rl.allowed) return { headers, error: apiError(429, "rate_limited", "Too many requests. Slow down.", { ...headers, "retry-after": String(rl.resetSeconds) }) };
  return { headers, client };
}
