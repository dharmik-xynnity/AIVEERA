import type { Certificate, Database, Organization } from "@/lib/types";
import { getDb, mutate } from "@/lib/db/store";
import { sqlQuery } from "@/lib/db/postgres";
import { hasFeature } from "@/lib/services/plans";
import { ensureSigningKey } from "./keys";
import { buildOpenBadgeCredential, signCredentialJwt, type OpenBadgeCredential } from "./open-badge";
import { isIssued } from "@/lib/certificate/status";

/**
 * Stores and serves the Open Badges 3.0 credential of each issued certificate (AV-69).
 * The credential is signed in the same change that issues the certificate and written to certificate_credentials;
 * certificates issued before the organization had the feature get theirs the first time it is requested.
 */

export interface StoredCredential {
  certificateId: string;
  keyId: string;
  credential: OpenBadgeCredential;
  jwt: string;
  createdAt: string;
}

export function openBadgesEnabled(db: Database, org: Organization) {
  return hasFeature(db, org, "open_badges");
}

/** Certificates whose credential can be downloaded: issued at some point (not drafts). */
export function credentialAvailable(cert: Pick<Certificate, "status" | "certificateHash">) {
  return isIssued(cert) && Boolean(cert.certificateHash);
}

/**
 * Next free status-list index for an organization. Cached for the duration of one change (keyed by the change's
 * pending-SQL array, which store.ts replaces after every save), so a bulk issue does not rescan every certificate.
 */
const nextIndexCache = new WeakMap<object, Map<string, number>>();
function nextStatusIndex(db: Database, orgId: string) {
  let perChange = nextIndexCache.get(db.sql);
  if (!perChange) nextIndexCache.set(db.sql, (perChange = new Map()));
  let next = perChange.get(orgId);
  if (next === undefined) {
    next = 0;
    for (const c of db.certificates) if (c.organizationId === orgId && c.statusListIndex != null && c.statusListIndex >= next) next = c.statusListIndex + 1;
  }
  perChange.set(orgId, next + 1);
  return next;
}

/** Signs the certificate's credential inside the current change and queues it to be stored with the certificate. */
export function signCredentialTx(db: Database, cert: Certificate, org: Organization): StoredCredential {
  if (!credentialAvailable(cert)) throw new Error("Only issued certificates have a credential");
  const key = ensureSigningKey(db, org.id);
  if (cert.statusListIndex == null) cert.statusListIndex = nextStatusIndex(db, org.id);
  const credential = buildOpenBadgeCredential(cert, org, { statusListIndex: cert.statusListIndex });
  const jwt = signCredentialJwt(credential, key);
  const createdAt = new Date().toISOString();
  db.sql.push({
    text: `INSERT INTO certificate_credentials (certificate_id, organization_id, key_id, credential, jwt, created_at)
           VALUES ($1, $2, $3, $4, $5, $6)
           ON CONFLICT (certificate_id) DO UPDATE SET key_id = EXCLUDED.key_id, credential = EXCLUDED.credential, jwt = EXCLUDED.jwt,
             created_at = EXCLUDED.created_at, deleted_at = NULL`,
    params: [cert.id, org.id, key.id, JSON.stringify(credential), jwt, createdAt],
  });
  return { certificateId: cert.id, keyId: key.id, credential, jwt, createdAt };
}

/** Called when a certificate is sealed: signs its credential when the organization's plan includes Open Badges. */
export function issueCredentialIfEnabled(db: Database, cert: Certificate, org: Organization) {
  if (!openBadgesEnabled(db, org)) return null;
  try {
    return signCredentialTx(db, cert, org);
  } catch (error) {
    // Never block issuing on the credential: it is signed the first time it is requested (getOrCreateCredential).
    console.error(`[open-badges] Could not sign the credential for ${cert.certificateNumber} at issue:`, error);
    return null;
  }
}

export async function loadStoredCredential(certificateId: string): Promise<StoredCredential | null> {
  const res = await sqlQuery(
    "SELECT certificate_id, key_id, credential, jwt, created_at FROM certificate_credentials WHERE certificate_id = $1 AND deleted_at IS NULL",
    [certificateId],
  );
  const row = res.rows[0];
  if (!row) return null;
  return {
    certificateId: row.certificate_id, keyId: row.key_id, credential: row.credential, jwt: row.jwt,
    createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at),
  };
}

/** The stored credential, signing it now if the certificate was issued before the organization had the feature. */
export async function getOrCreateCredential(certificateId: string): Promise<StoredCredential | null> {
  const stored = await loadStoredCredential(certificateId);
  if (stored) return stored;
  const db = await getDb();
  const cert = db.certificates.find((c) => c.id === certificateId);
  const org = cert && db.organizations.find((o) => o.id === cert.organizationId);
  if (!cert || !org || !credentialAvailable(cert) || !openBadgesEnabled(db, org)) return null;
  return await mutate((d) => {
    const c = d.certificates.find((x) => x.id === certificateId);
    const o = c && d.organizations.find((x) => x.id === c.organizationId);
    if (!c || !o) return null;
    return signCredentialTx(d, c, o);
  });
}
