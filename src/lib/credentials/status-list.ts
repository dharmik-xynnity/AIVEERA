import zlib from "node:zlib";
import type { Certificate, Database, Organization } from "@/lib/types";
import { appUrl } from "@/lib/utils";
import { activeKey, issuerDid } from "./keys";
import { signCredentialJwt, statusListUrl } from "./open-badge";

/**
 * W3C Bitstring Status List for an organization's Open Badges credentials (revocation purpose).
 * Each credential's statusListIndex points at one bit; a set bit means the certificate is no longer valid
 * (revoked, replaced or invalidated). The list is at least 16 KB (131,072 entries), for group privacy.
 * Suspension and caching/ETag behaviour are part of AV-72.
 */

const MIN_BITS = 131_072;
const REVOKED: Certificate["status"][] = ["revoked", "replaced", "invalid"];

export function isRevokedForList(cert: Pick<Certificate, "status">) {
  return REVOKED.includes(cert.status);
}

/** GZIP-compressed bitstring, multibase base64url ("u" prefix). Index 0 is the most significant bit of the first byte. */
export function encodeBitstring(setIndexes: number[], minBits = MIN_BITS) {
  const highest = setIndexes.length ? Math.max(...setIndexes) + 1 : 0;
  const bits = Math.max(minBits, Math.ceil(highest / 8) * 8);
  const bytes = new Uint8Array(bits / 8);
  for (const i of setIndexes) bytes[i >> 3] |= 0x80 >> (i & 7);
  return `u${zlib.gzipSync(bytes).toString("base64url")}`;
}

export function decodeBitstring(encoded: string) {
  if (!encoded.startsWith("u")) throw new Error("Expected multibase base64url");
  return new Uint8Array(zlib.gunzipSync(Buffer.from(encoded.slice(1), "base64url")));
}

export function bitIsSet(bytes: Uint8Array, index: number) {
  return ((bytes[index >> 3] ?? 0) & (0x80 >> (index & 7))) !== 0;
}

/** The unsigned BitstringStatusListCredential for an organization. */
export function buildStatusListCredential(db: Database, org: Organization, base = appUrl(), now = new Date()) {
  const url = statusListUrl(org, base);
  const revoked = db.certificates
    .filter((c) => c.organizationId === org.id && c.statusListIndex != null && isRevokedForList(c))
    .map((c) => c.statusListIndex!);
  return {
    "@context": ["https://www.w3.org/ns/credentials/v2"],
    id: url,
    type: ["VerifiableCredential", "BitstringStatusListCredential"],
    issuer: issuerDid(org, base),
    validFrom: now.toISOString().replace(/\.\d{3}Z$/, "Z"),
    credentialSubject: { id: `${url}#list`, type: "BitstringStatusList", statusPurpose: "revocation", encodedList: encodeBitstring(revoked) },
  };
}

/** Signed status list (VC-JWT), or null when the organization has never signed a credential. */
export function signedStatusList(db: Database, org: Organization, base = appUrl()) {
  const key = activeKey(db, org.id);
  if (!key) return null;
  const credential = buildStatusListCredential(db, org, base);
  return { credential, jwt: signCredentialJwt(credential, key) };
}
