import { effectiveStatus, isIssued } from "@/lib/certificate/status";
import type { Certificate, Database, EffectiveStatus, Organization } from "@/lib/types";

/**
 * Recipient portal rules (AV-73) that need no database: which certificates belong to an account, what its public
 * profile shows, handle rules and the data export. Account storage is in services/recipient-accounts.ts.
 */

export interface RecipientAccount {
  id: string;
  displayName: string;
  primaryEmail: string;
  handle: string | null;
  profilePublic: boolean;
  sessionVersion: number;
  locale: string | null;
  lastLoginAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface RecipientEmail {
  id: string;
  accountId: string;
  email: string;
  verifiedAt: string;
}

export interface PortalCertificate {
  certificate: Certificate;
  organization: Organization;
  status: EffectiveStatus;
  hidden: boolean;
  /** the certificate that replaced this one, when it was replaced */
  replacement: { certificateNumber: string; title: string } | null;
}

/** Statuses a public profile may show. Revoked, replaced and suspended certificates stay private to the recipient. */
const PUBLIC_STATUSES: EffectiveStatus[] = ["valid", "expired"];

export const HANDLE_RULE = /^[a-z0-9](?:[a-z0-9-]{1,30}[a-z0-9])$/;
const RESERVED_HANDLES = new Set(["admin", "api", "app", "me", "u", "verify", "login", "support", "aiveera", "aivira", "help", "settings"]);

export function normalizeEmail(email: string) {
  return email.trim().toLowerCase();
}

/** The handle in its stored form, or an error message. */
export function checkHandle(raw: string): { handle: string } | { error: string } {
  const handle = raw.trim().toLowerCase();
  if (!HANDLE_RULE.test(handle) || handle.includes("--")) {
    return { error: "Use 3 to 32 lowercase letters, numbers or single hyphens, starting and ending with a letter or number." };
  }
  if (RESERVED_HANDLES.has(handle)) return { error: "That profile address is reserved. Choose another one." };
  return { handle };
}

/** A starting handle from a name or email, e.g. "Asha Patel" → "asha-patel" (the caller makes it unique). */
export function suggestHandle(nameOrEmail: string) {
  const base = nameOrEmail.split("@")[0].normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase()
    .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 28).replace(/-+$/g, "");
  return base.length >= 3 ? base : `${base || "me"}-${Math.random().toString(36).slice(2, 6)}`.replace(/^-/, "");
}

/** Every non-draft certificate issued to one of the emails, newest first, across all organizations. */
export function certificatesForEmails(db: Pick<Database, "certificates" | "organizations">, emails: string[], hiddenIds: Iterable<string> = []): PortalCertificate[] {
  const wanted = new Set(emails.map(normalizeEmail).filter(Boolean));
  if (!wanted.size) return [];
  const hidden = new Set(hiddenIds);
  const orgs = new Map(db.organizations.map((o) => [o.id, o]));
  const byId = new Map(db.certificates.map((c) => [c.id, c]));
  const out: PortalCertificate[] = [];
  for (const certificate of db.certificates) {
    if (!isIssued(certificate) || !certificate.recipientEmail || !wanted.has(normalizeEmail(certificate.recipientEmail))) continue;
    const organization = orgs.get(certificate.organizationId);
    if (!organization) continue;
    const next = certificate.replacedById ? byId.get(certificate.replacedById) : undefined;
    out.push({
      certificate, organization, status: effectiveStatus(certificate), hidden: hidden.has(certificate.id),
      replacement: next && isIssued(next) ? { certificateNumber: next.certificateNumber, title: next.title } : null,
    });
  }
  return out.sort((a, b) => (b.certificate.issuedAt ?? "").localeCompare(a.certificate.issuedAt ?? "") || b.certificate.createdAt.localeCompare(a.certificate.createdAt));
}

/** What /u/<handle> lists: certificates the recipient did not hide, and only while they are valid or expired. */
export function publicProfileCertificates(list: PortalCertificate[]) {
  return list.filter((item) => !item.hidden && PUBLIC_STATUSES.includes(item.status));
}

/** The recipient's data (GDPR access / portability): account, addresses, preferences and their certificates. */
export function buildRecipientExport(account: RecipientAccount, emails: RecipientEmail[], certificates: PortalCertificate[], exportedAt = new Date().toISOString()) {
  return {
    exportedAt,
    account: {
      id: account.id, displayName: account.displayName, primaryEmail: account.primaryEmail, handle: account.handle,
      profilePublic: account.profilePublic, locale: account.locale, lastLoginAt: account.lastLoginAt, createdAt: account.createdAt,
    },
    emails: emails.map((e) => ({ email: e.email, verifiedAt: e.verifiedAt })),
    certificates: certificates.map(({ certificate: c, organization, status, hidden, replacement }) => ({
      certificateNumber: c.certificateNumber, title: c.title, organization: organization.name, recipientName: c.recipientName,
      recipientEmail: c.recipientEmail, issuedAt: c.issuedAt, expiresAt: c.expiresAt, status, verificationUrl: c.verificationUrl,
      hiddenFromProfile: hidden, replacedBy: replacement?.certificateNumber ?? null,
    })),
  };
}

export type ClaimCheck = { ok: true; merge: boolean } | { ok: false; reason: "sign_in" | "wrong_account" | "consent" };

/**
 * Whether a claim link may be confirmed. The person confirming must be signed in as the account that asked for the
 * address (the link alone proves the mailbox, not who the requester is), and merging another account that already
 * uses the address needs explicit consent.
 */
export function checkClaim(p: { requesterId: string; sessionAccountId: string | null; ownerAccountId: string | null; mergeConsent: boolean }): ClaimCheck {
  if (!p.sessionAccountId) return { ok: false, reason: "sign_in" };
  if (p.sessionAccountId !== p.requesterId) return { ok: false, reason: "wrong_account" };
  const merge = Boolean(p.ownerAccountId && p.ownerAccountId !== p.requesterId);
  if (merge && !p.mergeConsent) return { ok: false, reason: "consent" };
  return { ok: true, merge };
}
