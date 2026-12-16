import { getDb } from "@/lib/db/store";
import { json, notFound, orgDidDocument } from "@/lib/credentials/publish";
import { organizationKeys } from "@/lib/credentials/keys";

/** GET /issuers/{organizationId}/did.json — resolves did:web:<app host>:issuers:<organizationId>. */
export async function GET(_req: Request, { params }: { params: Promise<{ orgId: string }> }) {
  const { orgId } = await params;
  const db = await getDb();
  const org = db.organizations.find((o) => o.id === orgId);
  if (!org || !organizationKeys(db, org.id).length) return notFound();
  return json(orgDidDocument(db, org), "application/did+json");
}
