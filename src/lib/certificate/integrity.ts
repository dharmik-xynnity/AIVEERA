import type { Certificate } from "@/lib/types";
import { canonicalize, hmac, safeEqual, sha256 } from "@/lib/crypto";

/**
 * SRS §14 — Digital certificate security.
 * Certificate Data → Canonical Data → SHA-256 → Fingerprint (stored) → HMAC signature (platform seal)
 */
export function canonicalCertificateData(c: Certificate) {
  const data: Record<string, unknown> = {
    v: 1,
    certificateNumber: c.certificateNumber,
    organizationId: c.organizationId,
    recipientName: c.recipientName,
    recipientEmail: c.recipientEmail,
    recipientExternalId: c.recipientExternalId,
    title: c.title,
    description: c.description,
    type: c.type,
    courseName: c.courseName,
    courseDuration: c.courseDuration,
    grade: c.grade,
    credentialLevel: c.credentialLevel,
    metadata: c.metadata,
    issuerName: c.issuerName,
    issuerDesignation: c.issuerDesignation,
    issuedAt: c.issuedAt,
    expiresAt: c.expiresAt,
    replacesId: c.replacesId,
    designHash: sha256(canonicalize(c.design)),
  };
  // AV-77: signatures are sealed too. Only added when there are any, so certificates issued before keep their fingerprint.
  if (c.signatures?.length) {
    data.signatures = c.signatures.map((s) => ({
      signatoryId: s.signatoryId, name: s.name, designation: s.designation, slotIds: s.slotIds, signedAt: s.signedAt,
      imageHash: s.image ? sha256(s.image) : null,
    }));
  }
  return data;
}

export function computeFingerprint(c: Certificate) {
  return sha256(canonicalize(canonicalCertificateData(c)));
}

export function signFingerprint(fingerprint: string) {
  return hmac(`aivira-certificate:${fingerprint}`);
}

export function checkIntegrity(c: Certificate) {
  if (!c.certificateHash || !c.signature) return { fingerprintMatches: false, signatureValid: false, intact: false };
  const recomputed = computeFingerprint(c);
  const fingerprintMatches = safeEqual(recomputed, c.certificateHash);
  const signatureValid = safeEqual(signFingerprint(c.certificateHash), c.signature);
  return { fingerprintMatches, signatureValid, intact: fingerprintMatches && signatureValid };
}
