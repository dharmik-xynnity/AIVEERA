import type { AuditLog } from "@/lib/types";

export const AUDIT_CATEGORIES = [
  { key: "certificate", label: "Certificates" },
  { key: "template", label: "Templates" },
  { key: "recipient", label: "Recipients" },
  { key: "bulk", label: "Bulk jobs" },
  { key: "organization", label: "Organization" },
  { key: "branding", label: "Branding" },
  { key: "user", label: "Users & sign-in" },
  { key: "staff", label: "Team" },
  { key: "apikey", label: "API keys" },
  { key: "webhook", label: "Webhooks" },
  { key: "settings", label: "Platform settings" },
  { key: "plan", label: "Plans" },
  { key: "category", label: "Categories" },
  { key: "country", label: "Countries" },
  { key: "email_template", label: "Email templates" },
  { key: "fraud", label: "Fraud reports" },
  { key: "ai", label: "AI" },
] as const;

/** Security-relevant actions (also used as a PostgreSQL pattern). */
export const SECURITY_ACTIONS = "^(user\\.(login_failed|suspended|mfa_disabled|password_reset)|certificate\\.(revoked|suspended)|apikey\\.|credential_key\\.|pdf_certificate\\.|organization\\.(suspended|rejected)|settings\\.(updated|payment_)|ai\\.(settings_updated|provider_))";
const SECURITY = new RegExp(SECURITY_ACTIONS);

export function isSecurityEvent(action: string) {
  return SECURITY.test(action);
}

export interface AuditFilters {
  q?: string;
  category?: string;
  actor?: string;
  entity?: string;
  from?: string;
  to?: string;
  changes?: boolean;
  security?: boolean;
  org?: string;
}

export function auditFiltersFromParams(sp: Record<string, string | undefined>): AuditFilters {
  return {
    q: sp.q || undefined,
    category: sp.category || undefined,
    actor: sp.actor || undefined,
    entity: sp.entity || undefined,
    from: sp.from || undefined,
    to: sp.to || undefined,
    changes: sp.changes === "1",
    security: sp.security === "1",
    org: sp.org || undefined,
  };
}

export function parseUserAgent(ua: string | null) {
  if (!ua) return "Unknown client";
  if (/python|curl|postman|axios|httpclient|connector/i.test(ua)) return ua.split(" ")[0];
  const browser = /Edg\/(\d+)/.exec(ua) ? `Edge ${/Edg\/(\d+)/.exec(ua)![1]}` : /Chrome\/(\d+)/.exec(ua) ? `Chrome ${/Chrome\/(\d+)/.exec(ua)![1]}` : /Firefox\/(\d+)/.exec(ua) ? `Firefox ${/Firefox\/(\d+)/.exec(ua)![1]}` : /Version\/(\d+).*Safari/.exec(ua) ? `Safari ${/Version\/(\d+)/.exec(ua)![1]}` : "Browser";
  const os = /Windows NT 10/.test(ua) ? "Windows" : /Mac OS X/.test(ua) ? "macOS" : /Android/.test(ua) ? "Android" : /iPhone|iPad/.test(ua) ? "iOS" : /Linux/.test(ua) ? "Linux" : "";
  return os ? `${browser} · ${os}` : browser;
}

/** Deep link to the audited entity, when one exists in the current console. */
export function entityHref(l: AuditLog, scope: "org" | "admin") {
  if (!l.entityId) return null;
  if (scope === "org") {
    if (l.entityType === "certificate" && l.action !== "certificate.draft_deleted") return `/app/certificates/${l.entityId}`;
    if (l.entityType === "template") return `/app/templates/${l.entityId}`;
    if (l.entityType === "recipient") return `/app/recipients/${l.entityId}`;
    if (l.entityType === "job") return `/app/bulk/${l.entityId}`;
    if (l.entityType === "organization") return "/app/settings";
    if (l.entityType === "user") return "/app/team";
    if (l.entityType === "api_key" || l.entityType === "webhook") return "/app/developers";
    return null;
  }
  if (l.entityType === "organization") return `/admin/organizations/${l.entityId}`;
  if (l.entityType === "certificate") return `/admin/certificates?q=${encodeURIComponent(l.certificateNumber ?? l.entityId)}`;
  if (l.entityType === "user") return "/admin/users";
  if (l.entityType === "fraud_report") return "/admin/fraud";
  if (l.entityType === "plan") return "/admin/plans";
  if (l.entityType === "category") return "/admin/categories";
  if (l.entityType === "email_template") return "/admin/email-templates";
  if (l.entityType === "payment_provider" || l.entityType === "payment_settings") return "/admin/payments";
  if (l.entityType === "settings") return "/admin/settings";
  return null;
}

export function entityName(l: AuditLog) {
  if (l.certificateNumber) return l.certificateNumber;
  if (l.entityType === "user" && l.entityId && l.entityId === l.userId && l.userName) return l.userName;
  const v = (l.newValue ?? l.previousValue) as Record<string, unknown> | null;
  const name = v && typeof v === "object" ? (v.name ?? v.title ?? v.email ?? v.url ?? v.subject) : null;
  if (typeof name === "string" && name) return name;
  if (l.metadata && typeof l.metadata.template === "string") return l.metadata.template;
  return l.entityId ? l.entityId.slice(0, 14) : "—";
}
