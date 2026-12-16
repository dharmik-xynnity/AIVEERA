import { getDb } from "@/lib/db/store";
import { customDomainDidDocument, json, notFound } from "@/lib/credentials/publish";

/** GET /.well-known/did.json — on an organization's verified custom domain, resolves did:web:<domain>. */
export async function GET(req: Request) {
  const db = await getDb();
  const doc = customDomainDidDocument(db, req.headers.get("x-forwarded-host") ?? req.headers.get("host"));
  return doc ? json(doc, "application/did+json") : notFound();
}
