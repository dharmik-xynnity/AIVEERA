import { NextResponse } from "next/server";
import type { Database, Organization } from "@/lib/types";
import { didDocument, issuerDid, organizationKeys, organizationForHost, publishedJwk, didWebFor } from "./keys";

/** Public key documents for verifiers (DID documents and JWKS). Only public keys are ever published. */

const headers = { "cache-control": "public, max-age=300", "access-control-allow-origin": "*" };

export function json(body: unknown, contentType = "application/json") {
  return new NextResponse(JSON.stringify(body, null, 2), { headers: { ...headers, "content-type": `${contentType}; charset=utf-8` } });
}

export const notFound = () => NextResponse.json({ error: "not_found" }, { status: 404 });

export function orgDidDocument(db: Database, org: Organization) {
  const did = issuerDid(org);
  const domainDid = org.customDomainVerified && org.customDomain ? didWebFor(`https://${org.customDomain}`) : null;
  return didDocument(did, organizationKeys(db, org.id), domainDid ? [domainDid] : []);
}

/** DID document for a verified custom domain (did:web:<domain>), listing the same keys under that DID. */
export function customDomainDidDocument(db: Database, host: string | null) {
  const org = organizationForHost(db, host);
  if (!org) return null;
  const did = didWebFor(`https://${org.customDomain}`);
  return didDocument(did, organizationKeys(db, org.id), [issuerDid(org)]);
}

/** JWKS: every published key of the given organizations, with the DID URL as kid (the kid in each VC-JWT header). */
export function jwks(db: Database, orgs: Organization[]) {
  return { keys: orgs.flatMap((o) => organizationKeys(db, o.id).map((k) => publishedJwk(issuerDid(o), k))) };
}
