import { headers } from "next/headers";

export interface ClientInfo {
  ip: string;
  ipAnonymized: string;
  userAgent: string;
  country: string;
  device: "desktop" | "mobile" | "tablet" | "bot";
}

export function anonymizeIp(ip: string) {
  if (!ip) return "0.0.0.0";
  if (ip === "::1" || ip === "127.0.0.1" || ip === "::ffff:127.0.0.1") return "127.0.0.0";
  if (ip.includes(".")) {
    const parts = ip.replace(/^::ffff:/, "").split(".");
    if (parts.length === 4) return `${parts[0]}.${parts[1]}.${parts[2]}.0`;
  }
  if (ip.includes(":")) return `${ip.split(":").slice(0, 3).join(":")}::`;
  return ip;
}

export function detectDevice(ua: string): ClientInfo["device"] {
  const s = ua.toLowerCase();
  if (/bot|crawler|spider|curl|wget|python|httpclient|axios|postman/.test(s)) return "bot";
  if (/ipad|tablet/.test(s)) return "tablet";
  if (/mobi|iphone|android/.test(s)) return "mobile";
  return "desktop";
}

export function clientInfoFromHeaders(h: Headers): ClientInfo {
  const ip = (h.get("x-forwarded-for")?.split(",")[0] ?? h.get("x-real-ip") ?? "127.0.0.1").trim();
  const userAgent = h.get("user-agent") ?? "unknown";
  const country = (h.get("cf-ipcountry") ?? h.get("x-vercel-ip-country") ?? h.get("x-country") ?? "Unknown").toUpperCase();
  return { ip, ipAnonymized: anonymizeIp(ip), userAgent: userAgent.slice(0, 300), country: country === "UNKNOWN" ? "Unknown" : country, device: detectDevice(userAgent) };
}

export async function getClientInfo(): Promise<ClientInfo> {
  return clientInfoFromHeaders(await headers());
}

// ---------------- Rate limiting (shared by every server) ----------------
/**
 * Sliding-window limit kept in PostgreSQL (rate_limits), so it holds however many servers there are. The previous window
 * counts in proportion to how much of it the last `windowMs` still covers. If the database cannot be reached the request
 * is allowed: everything the limit protects needs the database anyway.
 */
export async function rateLimit(key: string, limit: number, windowMs = 60_000) {
  const now = Date.now();
  const start = now - (now % windowMs);
  const resetSeconds = Math.ceil((start + windowMs - now) / 1000);
  try {
    const { sqlQuery } = await import("@/lib/db/postgres");
    const res = await sqlQuery<{ hits: number; previous: number }>(
      `WITH previous AS (SELECT hits FROM rate_limits WHERE key = $1 AND window_start = to_timestamp($3 / 1000.0)),
         hit AS (INSERT INTO rate_limits AS r (key, window_start, hits, expires_at) VALUES ($1, to_timestamp($2 / 1000.0), 1, to_timestamp($4 / 1000.0))
           ON CONFLICT (key, window_start) DO UPDATE SET hits = r.hits + 1 RETURNING hits)
       SELECT hit.hits, COALESCE((SELECT hits FROM previous), 0) AS previous FROM hit`,
      [key.slice(0, 300), start, start - windowMs, start + 2 * windowMs]);
    const { hits, previous } = res.rows[0];
    const used = hits + previous * (1 - (now - start) / windowMs);
    return { allowed: used <= limit, remaining: Math.max(0, Math.floor(limit - used)), limit, resetSeconds };
  } catch (error) {
    console.error("[rate-limit]", (error as Error).message);
    return { allowed: true, remaining: limit, limit, resetSeconds };
  }
}

/** Password policy (SRS §30) */
export function passwordIssues(pw: string, minLength: number) {
  const issues: string[] = [];
  if (pw.length < minLength) issues.push(`at least ${minLength} characters`);
  if (!/[A-Z]/.test(pw)) issues.push("an uppercase letter");
  if (!/[a-z]/.test(pw)) issues.push("a lowercase letter");
  if (!/[0-9]/.test(pw)) issues.push("a number");
  if (!/[^A-Za-z0-9]/.test(pw)) issues.push("a symbol");
  return issues;
}

/** Escape user-provided text for safe interpolation into HTML (emails). */
export function escapeHtml(s: string) {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}
