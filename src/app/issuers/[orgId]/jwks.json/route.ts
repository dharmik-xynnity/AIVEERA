import { getDb } from "@/lib/db/store";
import { json, jwks, notFound } from "@/lib/credentials/publish";

/** GET /issuers/{organizationId}/jwks.json — the organization's Open Badges signing keys as a JWK Set. */
export async function GET(_req: Request, { params }: { params: Promise<{ orgId: string }> }) {
  const { orgId } = await params;
  const db = await getDb();
  const org = db.organizations.find((o) => o.id === orgId);
  if (!org) return notFound();
  return json(jwks(db, [org]), "application/jwk-set+json");
}
