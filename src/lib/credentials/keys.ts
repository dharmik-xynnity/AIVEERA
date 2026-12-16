import crypto from "node:crypto";
import type { Database, Organization, SigningKey } from "@/lib/types";
import { newId } from "@/lib/crypto";
import { decryptSecret, encryptSecret } from "@/lib/ai/secret-box";
import { appUrl } from "@/lib/utils";

/**
 * Open Badges signing keys (AV-69). Each organization has one active Ed25519 key pair; the private key is stored
 * encrypted with the platform secret. Rotating retires the old key but keeps it published, so credentials signed
 * with it keep verifying.
 *
 * The issuer identifier is a did:web DID on the app domain: did:web:<host>:issuers:<orgId>, which resolves to
 * <APP_URL>/issuers/<orgId>/did.json. A verified custom domain also serves the keys at /.well-known/did.json.
 */

/** did:web method-specific id for a URL: host (port encoded as %3A) followed by any path segments. */
export function didWebFor(url: string, extraPath: string[] = []) {
  const u = new URL(url);
  const segments = u.pathname.split("/").filter(Boolean).map(encodeURIComponent);
  return ["did:web", encodeURIComponent(u.host), ...segments, ...extraPath.map(encodeURIComponent)].join(":");
}

/** The DID that issues an organization's credentials (stable: built from the organization id, not its slug or domain). */
export function issuerDid(org: Pick<Organization, "id">, base = appUrl()) {
  return didWebFor(base, ["issuers", org.id]);
}

/** DID URL of a key, used as the JWT `kid` and as the verification method id. */
export function keyDidUrl(did: string, key: Pick<SigningKey, "id">) {
  return `${did}#${key.id}`;
}

export function organizationKeys(db: Database, orgId: string) {
  return (db.signingKeys ?? []).filter((k) => k.organizationId === orgId);
}

export function activeKey(db: Database, orgId: string) {
  return organizationKeys(db, orgId).find((k) => k.status === "active") ?? null;
}

function generateKey(orgId: string): SigningKey {
  const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
  const jwk = publicKey.export({ format: "jwk" }) as { kty: string; crv: string; x: string };
  return {
    id: newId("key"),
    organizationId: orgId,
    algorithm: "Ed25519",
    publicJwk: { kty: "OKP", crv: "Ed25519", x: jwk.x },
    privateKey: encryptSecret(privateKey.export({ format: "pem", type: "pkcs8" }).toString()),
    status: "active",
    createdAt: new Date().toISOString(),
    retiredAt: null,
  };
}

/** Returns the organization's active key, creating one inside the current change if it has none. */
export function ensureSigningKey(db: Database, orgId: string): SigningKey {
  const existing = activeKey(db, orgId);
  if (existing) return existing;
  const key = generateKey(orgId);
  db.signingKeys = [...(db.signingKeys ?? []), key];
  return key;
}

/** Retires the active key (it stays published) and creates a new one. */
export function rotateSigningKey(db: Database, orgId: string): { retired: SigningKey | null; created: SigningKey } {
  const retired = activeKey(db, orgId);
  if (retired) {
    retired.status = "retired";
    retired.retiredAt = new Date().toISOString();
  }
  const created = generateKey(orgId);
  db.signingKeys = [...(db.signingKeys ?? []), created];
  return { retired, created };
}

const privateKeyCache = new Map<string, crypto.KeyObject>();

export function privateKeyObject(key: SigningKey): crypto.KeyObject {
  let cached = privateKeyCache.get(key.id);
  if (!cached) {
    cached = crypto.createPrivateKey(decryptSecret(key.privateKey));
    if (privateKeyCache.size > 500) privateKeyCache.clear();
    privateKeyCache.set(key.id, cached);
  }
  return cached;
}

/** Public JWK as published (never contains the private part). */
export function publishedJwk(did: string, key: SigningKey) {
  return { kty: key.publicJwk.kty, crv: key.publicJwk.crv, x: key.publicJwk.x, kid: keyDidUrl(did, key), alg: "EdDSA", use: "sig" };
}

/** DID document listing every key (active and retired) of an organization. */
export function didDocument(did: string, keys: SigningKey[], alsoKnownAs: string[] = []) {
  const methods = keys.map((k) => ({ id: keyDidUrl(did, k), type: "JsonWebKey2020", controller: did, publicKeyJwk: publishedJwk(did, k) }));
  return {
    "@context": ["https://www.w3.org/ns/did/v1", "https://w3id.org/security/suites/jws-2020/v1"],
    id: did,
    ...(alsoKnownAs.length ? { alsoKnownAs } : {}),
    verificationMethod: methods,
    assertionMethod: methods.map((m) => m.id),
  };
}

/** Finds the organization whose verified custom domain is this request host, if any. */
export function organizationForHost(db: Database, host: string | null) {
  if (!host) return null;
  const bare = host.toLowerCase().replace(/:\d+$/, "");
  return db.organizations.find((o) => o.customDomainVerified && o.customDomain && o.customDomain.toLowerCase() === bare) ?? null;
}
