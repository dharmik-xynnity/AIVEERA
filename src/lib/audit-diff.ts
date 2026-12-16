/**
 * Audit change comparison engine (pure, isomorphic).
 * Flattens before/after snapshots into field paths and classifies each field as added / removed / changed / unchanged.
 * Lists of primitives get item-level diffs; long text gets a word-level diff.
 */

export type DiffKind = "added" | "removed" | "changed" | "unchanged";

export interface DiffRow {
  key: string;
  path: string[];
  label: string;
  group: string | null;
  kind: DiffKind;
  before: unknown;
  after: unknown;
  listAdded?: string[];
  listRemoved?: string[];
  listKept?: string[];
}

const LABELS: Record<string, string> = {
  planId: "Plan",
  billingCycle: "Billing cycle",
  verificationStatus: "Verification status",
  verificationNote: "Verification note",
  certificateLimit: "Monthly certificate limit",
  staffLimit: "Staff seats",
  priceMonthly: "Monthly price",
  priceYearly: "Yearly price",
  registrationNumber: "Registration number",
  customDomain: "Custom domain",
  customDomainVerified: "Custom domain verified",
  primaryColor: "Primary color",
  accentColor: "Accent color",
  verifyHeadline: "Verification page headline",
  emailFooter: "Email footer",
  hidePoweredBy: "White-label (hide “Powered by”)",
  sendIssueEmail: "Email on issue",
  notifyOnRevoke: "Notify on revoke",
  expiryReminders: "Expiry reminders",
  reminderDays: "Reminder schedule (days)",
  publicRevocationReason: "Public revocation reasons",
  recipientName: "Recipient name",
  recipientEmail: "Recipient email",
  recipientExternalId: "Recipient ID",
  externalId: "External ID",
  courseName: "Course / program",
  courseDuration: "Course duration",
  credentialLevel: "Credential level",
  issuerName: "Issuer name",
  issuerDesignation: "Issuer designation",
  issuedAt: "Issue date",
  expiresAt: "Expiration date",
  templateId: "Template",
  mfaEnabled: "Multi-factor authentication",
  fontSize: "Font size",
  letterSpacing: "Letter spacing",
  lineHeight: "Line height",
  strokeWidth: "Border weight",
  autoFit: "Auto-fit",
  backgroundImage: "Background image",
  backgroundOpacity: "Background image opacity",
  pageSize: "Page size",
  elementCount: "Element count",
  allowRegistration: "Allow registration",
  requireOrgVerification: "Require organization verification",
  requireEmailVerification: "Require email verification",
  enforceMfaForPrivileged: "Enforce MFA for administrators",
  sessionHours: "Session lifetime (hours)",
  passwordMinLength: "Minimum password length",
  maxFailedLogins: "Lockout threshold",
  verifyRateLimitPerMinute: "Verify rate limit / min",
  apiRateLimitPerMinute: "API rate limit / min",
  notFoundThreshold: "Enumeration alert threshold",
  requireMfaForPlatformAdmins: "Require MFA for platform administrators",
  retentionAuditDays: "Audit log retention (days)",
  retentionVerificationDays: "Verification log retention (days)",
  retentionEmailDays: "Email retention (days)",
  retentionWebhookDays: "Webhook delivery retention (days)",
  retentionArchive: "Archive before deleting",
  errorAlertsEnabled: "Email alerts for new errors",
  maintenanceBanner: "Maintenance banner",
  platformName: "Platform name",
  supportEmail: "Support email",
  salesEmail: "Sales email",
  publicReason: "Reason shown publicly",
  revokedAt: "Revoked at",
  replacedBy: "Replaced by",
  fingerprint: "Fingerprint",
};

export function humanize(key: string) {
  if (LABELS[key]) return LABELS[key];
  const s = key.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/[_.-]+/g, " ").trim();
  return s.charAt(0).toUpperCase() + s.slice(1).toLowerCase();
}

const isPlainObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isPrimitiveList = (v: unknown): v is (string | number | boolean)[] => Array.isArray(v) && v.every((x) => ["string", "number", "boolean"].includes(typeof x));

function flatten(value: unknown, prefix: string[] = [], out = new Map<string, { path: string[]; value: unknown }>()) {
  if (isPlainObject(value)) {
    const keys = Object.keys(value);
    if (!keys.length && prefix.length) out.set(prefix.join("."), { path: prefix, value: {} });
    for (const k of keys) flatten(value[k], [...prefix, k], out);
  } else if (prefix.length) {
    out.set(prefix.join("."), { path: prefix, value });
  } else if (value !== null && value !== undefined) {
    out.set("value", { path: ["value"], value });
  }
  return out;
}

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const empty = (v: unknown) => v === undefined || v === null || v === "";

/** Compare two audit snapshots. `null`/`undefined` snapshots mean "did not exist" (create / delete events). */
export function diffAudit(before: unknown, after: unknown): DiffRow[] {
  const a = flatten(before);
  const b = flatten(after);
  const keys = [...new Set([...a.keys(), ...b.keys()])];
  const rows: DiffRow[] = [];
  for (const key of keys) {
    const pa = a.get(key);
    const pb = b.get(key);
    const path = (pa ?? pb)!.path;
    const bv = pa?.value;
    const av = pb?.value;
    let kind: DiffKind;
    if (same(bv, av)) kind = "unchanged";
    else if (empty(bv) && !empty(av)) kind = before == null || !pa ? "added" : "changed";
    else if (!empty(bv) && empty(av)) kind = after == null || !pb ? "removed" : "changed";
    else kind = "changed";
    const row: DiffRow = {
      key,
      path,
      label: humanize(path[path.length - 1]),
      group: path.length > 1 ? path.slice(0, -1).map(humanize).join(" › ") : null,
      kind,
      before: bv,
      after: av,
    };
    if ((isPrimitiveList(bv) || bv === undefined || bv === null) && (isPrimitiveList(av) || av === undefined || av === null) && (Array.isArray(bv) || Array.isArray(av))) {
      const x = (bv as unknown[] | undefined ?? []).map(String);
      const y = (av as unknown[] | undefined ?? []).map(String);
      row.listAdded = y.filter((i) => !x.includes(i));
      row.listRemoved = x.filter((i) => !y.includes(i));
      row.listKept = y.filter((i) => x.includes(i));
    }
    rows.push(row);
  }
  const order: Record<DiffKind, number> = { changed: 0, added: 1, removed: 2, unchanged: 3 };
  return rows.sort((r1, r2) => (r1.group ?? "").localeCompare(r2.group ?? "") || order[r1.kind] - order[r2.kind]);
}

export function countChanges(before: unknown, after: unknown) {
  const rows = diffAudit(before, after);
  return {
    changed: rows.filter((r) => r.kind === "changed").length,
    added: rows.filter((r) => r.kind === "added").length,
    removed: rows.filter((r) => r.kind === "removed").length,
    total: rows.filter((r) => r.kind !== "unchanged").length,
  };
}

/** Word-level diff (LCS) for comparing long text values. */
export function wordDiff(before: string, after: string): { text: string; type: "same" | "add" | "del" }[] {
  const A = before.split(/(\s+)/);
  const B = after.split(/(\s+)/);
  if (A.length * B.length > 250_000) return [{ text: before, type: "del" }, { text: after, type: "add" }];
  const dp: number[][] = Array.from({ length: A.length + 1 }, () => new Array(B.length + 1).fill(0));
  for (let i = A.length - 1; i >= 0; i--) for (let j = B.length - 1; j >= 0; j--) dp[i][j] = A[i] === B[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
  const out: { text: string; type: "same" | "add" | "del" }[] = [];
  const push = (text: string, type: "same" | "add" | "del") => {
    const last = out[out.length - 1];
    if (last && last.type === type) last.text += text;
    else out.push({ text, type });
  };
  let i = 0;
  let j = 0;
  while (i < A.length && j < B.length) {
    if (A[i] === B[j]) { push(A[i], "same"); i++; j++; }
    else if (dp[i + 1][j] >= dp[i][j + 1]) { push(A[i], "del"); i++; }
    else { push(B[j], "add"); j++; }
  }
  while (i < A.length) push(A[i++], "del");
  while (j < B.length) push(B[j++], "add");
  return out;
}

/** Human-readable rendering of a single audit value. */
export function describeValue(v: unknown): { text: string; kind: "empty" | "bool" | "color" | "image" | "date" | "text" | "number" | "json" } {
  if (v === undefined || v === null || v === "") return { text: "—", kind: "empty" };
  if (typeof v === "boolean") return { text: v ? "Enabled" : "Disabled", kind: "bool" };
  if (typeof v === "number") return { text: v.toLocaleString("en-US"), kind: "number" };
  if (typeof v === "string") {
    if (/^#[0-9a-f]{6}$/i.test(v)) return { text: v.toLowerCase(), kind: "color" };
    if (v.startsWith("data:image/")) return { text: `Image (${Math.round((v.length * 0.75) / 1024)} KB)`, kind: "image" };
    if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(v)) return { text: `${v.slice(0, 10)} ${v.slice(11, 16)} UTC`, kind: "date" };
    return { text: v, kind: "text" };
  }
  if (Array.isArray(v)) return { text: v.length ? v.map(String).join(", ") : "None", kind: "text" };
  return { text: JSON.stringify(v), kind: "json" };
}
