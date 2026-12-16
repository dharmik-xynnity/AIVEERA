import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const CROCKFORD = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

let cachedSecret: string | null = null;

/** Platform secret used for session JWTs and certificate signatures. */
export function getAppSecret(): string {
  if (cachedSecret) return cachedSecret;
  if (process.env.AUTH_SECRET && process.env.AUTH_SECRET.length >= 32) {
    cachedSecret = process.env.AUTH_SECRET;
    return cachedSecret;
  }
  // Serverless deployments have a read-only filesystem and no shared disk, so a
  // per-instance file secret would crash or silently split sessions across instances.
  if (process.env.NODE_ENV === "production" && !process.env.AIVIRA_DATA_DIR) {
    throw new Error("AUTH_SECRET must be set to at least 32 characters in production.");
  }
  const dir = path.resolve(process.env.AIVIRA_DATA_DIR ?? path.join(process.cwd(), "data"));
  const file = path.join(dir, ".secret");
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  if (fs.existsSync(file)) {
    cachedSecret = fs.readFileSync(file, "utf8").trim();
  } else {
    cachedSecret = crypto.randomBytes(48).toString("base64url");
    fs.writeFileSync(file, cachedSecret, "utf8");
  }
  return cachedSecret;
}

export function newId(prefix: string) {
  return `${prefix}_${crypto.randomBytes(9).toString("base64url")}`;
}

export function randomCode(length: number, alphabet = CROCKFORD) {
  const bytes = crypto.randomBytes(length);
  let out = "";
  for (let i = 0; i < length; i++) out += alphabet[bytes[i] % alphabet.length];
  return out;
}

/** Non-sequential, unguessable certificate number, e.g. CERT-2026-8F7A91C4 (32^8 ≈ 1.1e12 space). */
export function generateCertificateNumber(isTaken: (n: string) => boolean, year = new Date().getFullYear()) {
  for (let i = 0; i < 20; i++) {
    const candidate = `CERT-${year}-${randomCode(8)}`;
    if (!isTaken(candidate)) return candidate;
  }
  throw new Error("Unable to allocate a unique certificate number");
}

export function sha256(input: string | Buffer) {
  return crypto.createHash("sha256").update(input).digest("hex");
}

export function hmac(input: string) {
  return crypto.createHmac("sha256", getAppSecret()).update(input).digest("hex");
}

export function safeEqual(a: string, b: string) {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && crypto.timingSafeEqual(ab, bb);
}

/** Deterministic JSON serialization (sorted keys) used as canonical certificate data. */
export function canonicalize(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value ?? null);
  if (Array.isArray(value)) return `[${value.map(canonicalize).join(",")}]`;
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj)
    .filter((k) => obj[k] !== undefined)
    .sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalize(obj[k])}`).join(",")}}`;
}

export function randomToken(bytes = 32) {
  return crypto.randomBytes(bytes).toString("base64url");
}
