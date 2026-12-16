import { getDb } from "@/lib/db/store";
import { json, jwks } from "@/lib/credentials/publish";
import { organizationForHost } from "@/lib/credentials/keys";

/**
 * GET /.well-known/jwks.json — Open Badges signing keys. On a verified custom domain: that organization's keys;
 * on the app domain: the keys of every organization (active and retired, so older credentials keep verifying).
 */
export async function GET(req: Request) {
  const db = await getDb();
  const org = organizationForHost(db, req.headers.get("x-forwarded-host") ?? req.headers.get("host"));
  const orgs = org ? [org] : db.organizations.filter((o) => (db.signingKeys ?? []).some((k) => k.organizationId === o.id));
  return json(jwks(db, orgs), "application/jwk-set+json");
}
