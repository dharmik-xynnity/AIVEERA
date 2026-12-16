export type MailAuthMode = "default" | "static";
export type MailTransport = "ses" | "smtp" | "outbox";

export interface MailConfig {
  enabled: boolean;
  region: string;
  profile: string;
  authMode: MailAuthMode;
  accessKeyId: string;
  secretAccessKey: string;
  from: string;
}

/** Strip stray braces or URL-encoded braces from an AWS region string. */
export function sanitizeAwsRegion(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const cleaned = raw
    .trim()
    .replaceAll("%7D", "")
    .replaceAll("%7d", "")
    .replaceAll("}", "")
    .replaceAll("{", "")
    .trim();
  return cleaned || null;
}

/**
 * Reads AIVEERA_<name>, like the other settings (AIVEERA_SCHEDULER, AIVEERA_SYNC_MS). The first release of SES
 * support used AIVIRA_<name>; it is still read when the new name is not set, so existing deployments keep working.
 */
function setting(env: Record<string, string | undefined>, name: string): string | undefined {
  return env[`AIVEERA_${name}`] ?? env[`AIVIRA_${name}`];
}

/** Read AWS SES v2 and sender settings from environment variables. */
export function getMailConfig(env: Record<string, string | undefined> = process.env): MailConfig {
  const rawMode = (setting(env, "MAIL_AUTH_MODE") ?? "default").trim().toLowerCase();
  const authMode: MailAuthMode = rawMode === "static" ? "static" : "default";
  const region =
    sanitizeAwsRegion(setting(env, "MAIL_AWS_REGION")) ??
    sanitizeAwsRegion(env.AWS_REGION) ??
    "us-east-2";
  const from = (setting(env, "MAIL_FROM") || env.SMTP_FROM || "AIVEERA <no-reply@aiveera.io>").trim();

  return {
    enabled: setting(env, "MAIL_ENABLED") === "true",
    region,
    profile: (setting(env, "MAIL_AWS_PROFILE") ?? "").trim(),
    authMode,
    accessKeyId: (setting(env, "SES_ACCESS_KEY_ID") ?? "").trim(),
    secretAccessKey: (setting(env, "SES_SECRET_ACCESS_KEY") ?? "").trim(),
    from,
  };
}

/** Return true when AWS SES v2 is enabled and has all required settings. */
export function isSesReady(config: MailConfig = getMailConfig()): boolean {
  if (!config.enabled || !config.from) return false;
  if (config.authMode === "static") {
    return Boolean(config.accessKeyId && config.secretAccessKey);
  }
  return true;
}

/** Return true when an SMTP relay is configured. */
export function smtpConfigured(env: Record<string, string | undefined> = process.env): boolean {
  return Boolean(env.SMTP_HOST?.trim());
}

/** Active outbound mail transport in priority order: SES v2 -> SMTP -> local outbox. */
export function activeMailTransport(env: Record<string, string | undefined> = process.env): MailTransport {
  if (isSesReady(getMailConfig(env))) return "ses";
  if (smtpConfigured(env)) return "smtp";
  return "outbox";
}

/** Mask an email address for safe server logging (e.g. `a***@example.com`). */
export function maskEmail(email: string): string {
  const at = email.indexOf("@");
  if (at <= 0) return "***";
  const local = email.slice(0, at);
  const domain = email.slice(at);
  return local.length === 1 ? `***${domain}` : `${local[0]}***${domain}`;
}
