import crypto from "node:crypto";
import { getAppSecret } from "@/lib/crypto";

/**
 * Encryption at rest for AI provider API keys (AES-256-GCM).
 * The key is derived from the platform secret (AUTH_SECRET), so database dumps never contain usable keys.
 * Format: v1.<iv>.<tag>.<ciphertext>, each part base64url.
 */

function key() {
  return crypto.createHash("sha256").update(`aiveera:ai-provider-keys:${getAppSecret()}`).digest();
}

export function encryptSecret(plain: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key(), iv);
  const data = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return ["v1", iv.toString("base64url"), cipher.getAuthTag().toString("base64url"), data.toString("base64url")].join(".");
}

export function decryptSecret(sealed: string): string {
  const [version, iv, tag, data] = sealed.split(".");
  if (version !== "v1" || !iv || !tag || !data) throw new Error("Unsupported key format");
  const decipher = crypto.createDecipheriv("aes-256-gcm", key(), Buffer.from(iv, "base64url"));
  decipher.setAuthTag(Buffer.from(tag, "base64url"));
  return Buffer.concat([decipher.update(Buffer.from(data, "base64url")), decipher.final()]).toString("utf8");
}

/** Last four characters, for display ("••••abcd"). */
export function secretHint(plain: string) {
  return plain.length > 8 ? plain.slice(-4) : "";
}
