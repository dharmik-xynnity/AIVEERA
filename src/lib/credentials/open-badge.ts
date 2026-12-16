import crypto from "node:crypto";
import type { Certificate, Organization, SigningKey } from "@/lib/types";
import { sha256 } from "@/lib/crypto";
import { appUrl } from "@/lib/utils";
import { issuerDid, keyDidUrl, privateKeyObject } from "./keys";

/**
 * Open Badges 3.0 (a W3C Verifiable Credential, VCDM 2.0) built from an issued certificate, secured as a VC-JWT
 * (1EdTech OB 3.0 §8.2: the credential is the JWT payload, plus iss / sub / jti / nbf / exp claims), signed EdDSA
 * with the organization's Ed25519 key. Revocation is published as a W3C Bitstring Status List (status-list.ts).
 */

export const OB_CONTEXT = ["https://www.w3.org/ns/credentials/v2", "https://purl.imsglobal.org/spec/ob/v3p0/context-3.0.3.json"];
export const OB_SCHEMA = "https://purl.imsglobal.org/spec/ob/v3p0/schema/json/ob_v3p0_achievementcredential_schema.json";

/** Certificate categories mapped to the OB 3.0 AchievementType vocabulary (others use the ext: prefix). */
const ACHIEVEMENT_TYPES: Record<string, string> = {
  "course-completion": "CertificateOfCompletion",
  "training-completion": "CertificateOfCompletion",
  achievement: "Achievement",
  participation: "ext:Participation",
  "professional-certification": "Certification",
  internship: "ext:Internship",
  workshop: "ext:Workshop",
  award: "Award",
  membership: "Membership",
};

export function achievementType(categorySlug: string) {
  return ACHIEVEMENT_TYPES[categorySlug] ?? "Certificate";
}

/** Deterministic urn:uuid from a seed (SHA-256, formatted as a version-8 UUID). */
export function urnUuid(seed: string) {
  const h = sha256(seed);
  const variant = ((parseInt(h[16], 16) & 0x3) | 0x8).toString(16);
  return `urn:uuid:${h.slice(0, 8)}-${h.slice(8, 12)}-8${h.slice(13, 16)}-${variant}${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

/** OB 3.0 IdentityHash: "sha256$" + hex SHA-256 of the identifier followed by the salt. */
export function identityHash(identifier: string, salt: string) {
  return `sha256$${sha256(identifier + salt)}`;
}

export function credentialUrl(cert: Pick<Certificate, "certificateNumber">, base = appUrl()) {
  return `${base}/api/credentials/${cert.certificateNumber}`;
}

export function statusListUrl(org: Pick<Organization, "id">, base = appUrl()) {
  return `${base}/api/v1/status-lists/${org.id}`;
}

const httpUrl = (v: string | null | undefined) => (v && /^https?:\/\//i.test(v) ? v : undefined);

export interface OpenBadgeCredential {
  "@context": string[];
  id: string;
  type: string[];
  issuer: { id: string; type: string[]; name: string; url?: string; email?: string; description?: string };
  name: string;
  description: string;
  validFrom: string;
  validUntil?: string;
  awardedDate?: string;
  credentialSubject: {
    id: string;
    type: string[];
    identifier: { type: "IdentityObject"; identityHash: string; identityType: string; hashed: true; salt: string }[];
    achievement: {
      id: string;
      type: string[];
      achievementType: string;
      name: string;
      description: string;
      criteria: { narrative: string };
      tag?: string[];
    };
  };
  credentialStatus: { id: string; type: "BitstringStatusListEntry"; statusPurpose: "revocation"; statusListIndex: string; statusListCredential: string };
  credentialSchema: { id: string; type: string }[];
}

/** Builds the OpenBadgeCredential for an issued certificate. `salt` is random unless given (tests). */
export function buildOpenBadgeCredential(
  cert: Certificate,
  org: Organization,
  opts: { statusListIndex: number; base?: string; salt?: string },
): OpenBadgeCredential {
  const base = opts.base ?? appUrl();
  const did = issuerDid(org, base);
  const salt = opts.salt ?? crypto.randomBytes(16).toString("hex");
  const identifier = cert.recipientEmail
    ? { value: cert.recipientEmail.trim().toLowerCase(), type: "emailAddress" }
    : { value: cert.recipientName.trim(), type: "name" };
  const achievementName = cert.courseName || cert.title;
  const achievementKey = sha256(`${cert.templateId}|${cert.type}|${achievementName}|${cert.credentialLevel ?? ""}`).slice(0, 20);
  const tags = [cert.credentialLevel, cert.courseDuration, cert.grade ? `Grade: ${cert.grade}` : null].filter((t): t is string => Boolean(t));
  const listUrl = statusListUrl(org, base);
  const index = String(opts.statusListIndex);
  return {
    "@context": OB_CONTEXT,
    id: credentialUrl(cert, base),
    type: ["VerifiableCredential", "OpenBadgeCredential"],
    issuer: {
      id: did,
      type: ["Profile"],
      name: org.name,
      ...(httpUrl(org.website) ? { url: httpUrl(org.website) } : {}),
      ...(org.email ? { email: org.email } : {}),
      ...(org.description ? { description: org.description } : {}),
    },
    name: cert.title,
    description: cert.description,
    validFrom: `${cert.issuedAt}T00:00:00Z`,
    ...(cert.expiresAt ? { validUntil: `${cert.expiresAt}T23:59:59Z` } : {}),
    ...(cert.issuedTimestamp ? { awardedDate: cert.issuedTimestamp } : {}),
    credentialSubject: {
      id: urnUuid(`aiveera-recipient:${cert.recipientId}`),
      type: ["AchievementSubject"],
      identifier: [{ type: "IdentityObject", identityHash: identityHash(identifier.value, salt), identityType: identifier.type, hashed: true, salt }],
      achievement: {
        id: `${base}/issuers/${org.id}/achievements/${achievementKey}`,
        type: ["Achievement"],
        achievementType: achievementType(cert.type),
        name: achievementName,
        description: cert.description,
        criteria: { narrative: cert.description },
        ...(tags.length ? { tag: tags } : {}),
      },
    },
    credentialStatus: { id: `${listUrl}#${index}`, type: "BitstringStatusListEntry", statusPurpose: "revocation", statusListIndex: index, statusListCredential: listUrl },
    credentialSchema: [{ id: OB_SCHEMA, type: "1EdTechJsonSchemaValidator2019" }],
  };
}

const b64url = (v: string | Buffer) => Buffer.from(v).toString("base64url");
const seconds = (isoTime: string) => Math.floor(Date.parse(isoTime) / 1000);

/** Signs any JSON payload as a compact JWS (EdDSA) with the key's DID URL as `kid`. */
export function signJwt(payload: Record<string, unknown>, key: SigningKey, did: string) {
  const header = { alg: "EdDSA", kid: keyDidUrl(did, key), typ: "JWT" };
  const input = `${b64url(JSON.stringify(header))}.${b64url(JSON.stringify(payload))}`;
  const signature = crypto.sign(null, Buffer.from(input), privateKeyObject(key));
  return `${input}.${signature.toString("base64url")}`;
}

/** VC-JWT for a verifiable credential: the credential plus the registered claims OB 3.0 §8.2.4.1 requires. */
export function signCredentialJwt(
  credential: { id: string; issuer: { id: string } | string; validFrom: string; validUntil?: string; credentialSubject: { id?: string } },
  key: SigningKey,
) {
  const iss = typeof credential.issuer === "string" ? credential.issuer : credential.issuer.id;
  return signJwt({
    ...credential,
    iss,
    ...(credential.credentialSubject.id ? { sub: credential.credentialSubject.id } : {}),
    jti: credential.id,
    nbf: seconds(credential.validFrom),
    ...(credential.validUntil ? { exp: seconds(credential.validUntil) } : {}),
  }, key, iss);
}

/** Decodes a compact JWS without verifying it (display only). */
export function decodeJwt(jwt: string): { header: Record<string, unknown>; payload: Record<string, unknown> } {
  const [h, p] = jwt.split(".");
  return { header: JSON.parse(Buffer.from(h, "base64url").toString("utf8")), payload: JSON.parse(Buffer.from(p, "base64url").toString("utf8")) };
}
