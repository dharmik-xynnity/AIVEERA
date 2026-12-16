import type { Certificate, Organization, VerificationMethod, VerificationResult } from "@/lib/types";
import { getDb } from "@/lib/db/store";
import { recentMisses, recordVerification } from "@/lib/db/logs";
import { newId } from "@/lib/crypto";
import { checkIntegrity } from "@/lib/certificate/integrity";
import { effectiveStatus, isIssued } from "@/lib/certificate/status";
import { rateLimit, type ClientInfo } from "@/lib/security";
import { dispatchWebhook } from "./webhooks";

const NUMBER_RE = /CERT-\d{4}-[0-9A-Z]{8}/;

/** Accepts a raw ID, a verification URL or QR payload and extracts the certificate number. */
export function normalizeCertificateNumber(input: string) {
  const s = decodeURIComponent(input).trim().toUpperCase().replace(/\s+/g, "");
  return NUMBER_RE.exec(s)?.[0] ?? s.slice(0, 40);
}

export function isWellFormed(n: string) {
  return /^CERT-\d{4}-[0-9A-Z]{8}$/.test(n);
}

export interface VerificationOutcome {
  result: VerificationResult;
  certificateNumber: string;
  certificate: Certificate | null;
  organization: Organization | null;
  replacement: Certificate | null;
  replaces: Certificate | null;
  integrity: { fingerprintMatches: boolean; signatureValid: boolean; intact: boolean } | null;
  checkedAt: string;
  throttled: boolean;
}

/**
 * Verification flow (SRS §33): find → status check → result, with logging,
 * per-IP rate limiting and enumeration protection (repeated not-found lookups are throttled).
 */
export async function verifyCertificate(
  rawInput: string,
  method: VerificationMethod,
  client: ClientInfo | null,
  opts: { log?: boolean; skipRateLimit?: boolean } = {},
): Promise<VerificationOutcome> {
  const db = await getDb();
  const number = normalizeCertificateNumber(rawInput);
  const checkedAt = new Date().toISOString();
  const base: VerificationOutcome = {
    result: "not_found", certificateNumber: number, certificate: null, organization: null, replacement: null,
    replaces: null, integrity: null, checkedAt, throttled: false,
  };

  if (client && !opts.skipRateLimit) {
    const rl = await rateLimit(`verify:${client.ip}`, db.settings.verifyRateLimitPerMinute);
    const misses = await recentMisses(client.ipAnonymized);
    if (!rl.allowed || misses >= db.settings.notFoundThreshold * 2) return { ...base, throttled: true };
  }

  const cert = isWellFormed(number) ? db.certificates.find((c) => c.certificateNumber === number) ?? null : null;
  let outcome: VerificationOutcome = base;
  if (cert && isIssued(cert)) {
    const org = db.organizations.find((o) => o.id === cert.organizationId) ?? null;
    const status = effectiveStatus(cert);
    const integrity = checkIntegrity(cert);
    let result: VerificationResult = status === "draft" ? "not_found" : (status as VerificationResult);
    if (!integrity.intact) result = "invalid"; // data failed validation against its fingerprint
    outcome = {
      ...base,
      result,
      certificate: cert,
      organization: org,
      integrity,
      replacement: cert.replacedById ? db.certificates.find((c) => c.id === cert.replacedById) ?? null : null,
      replaces: cert.replacesId ? db.certificates.find((c) => c.id === cert.replacesId) ?? null : null,
    };
  }

  // link-preview crawlers (LinkedIn, Slack, search engines…) open the page whenever a certificate link is shared: they
  // still get the page, but are not verifications — no log, no count, no failed-lookup alert, no webhook
  const crawler = method !== "api" && client?.device === "bot";
  if (opts.log !== false && !crawler) {
    await recordVerification({
        id: newId("vfy"),
        certificateId: outcome.certificate?.id ?? null,
        certificateNumber: number,
        organizationId: outcome.certificate?.organizationId ?? null,
        method,
        result: outcome.result,
        verifiedAt: checkedAt,
        ipAddress: client?.ipAnonymized ?? "0.0.0.0",
        userAgent: client?.userAgent ?? "unknown",
        device: method === "api" ? "api" : client?.device ?? "desktop",
        country: client?.country ?? "Unknown",
    });
    if (outcome.certificate) {
      dispatchWebhook(outcome.certificate.organizationId, "certificate.verified", {
        certificateId: number, result: outcome.result, method, verifiedAt: checkedAt,
      });
    }
  }
  return outcome;
}

/** Public projection — minimal personal data (SRS §38.8). */
export function publicVerificationPayload(o: VerificationOutcome) {
  if (o.throttled) return { certificateId: o.certificateNumber, status: "rate_limited" as const };
  if (!o.certificate) return { certificateId: o.certificateNumber, status: "not_found" as const, verifiedAt: o.checkedAt };
  const c = o.certificate;
  const org = o.organization;
  const showReason = c.revocationPublic && (org?.settings.publicRevocationReason ?? true);
  return {
    certificateId: c.certificateNumber,
    status: o.result,
    recipient: c.recipientName,
    certificateName: c.title,
    certificateType: c.type,
    issuer: org?.name ?? null,
    issuerId: org?.orgCode ?? null,
    issuerVerified: org?.verificationStatus === "verified",
    issuedAt: c.issuedAt,
    expiresAt: c.expiresAt,
    revokedAt: c.status === "revoked" ? c.revokedAt : null,
    revocationReason: c.status === "revoked" && showReason ? c.revocationReason : null,
    replacedBy: o.replacement?.certificateNumber ?? null,
    replaces: o.replaces?.certificateNumber ?? null,
    signatories: publicSignatories(c),
    fingerprint: c.certificateHash,
    integrity: o.integrity?.intact ?? false,
    verificationUrl: c.verificationUrl,
    verifiedAt: o.checkedAt,
  };
}

/** Who signed the certificate and when (AV-77). Images are not exposed through the API. */
export function publicSignatories(c: Pick<Certificate, "signatures">) {
  return (c.signatures ?? []).filter((s) => s.status === "signed").map((s) => ({ name: s.name, designation: s.designation, signedAt: s.signedAt }));
}
