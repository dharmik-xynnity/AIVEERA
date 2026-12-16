import { NextResponse } from "next/server";
import { getDb } from "@/lib/db/store";
import { toolJwks } from "@/lib/lms/lti";

/** GET /lti/{integrationId}/jwks.json — the tool's public key for this LMS connection (AV-79), as a JWK Set. */
export async function GET(_req: Request, { params }: { params: Promise<{ integrationId: string }> }) {
  const { integrationId } = await params;
  const db = await getDb();
  const integration = (db.lmsIntegrations ?? []).find((i) => i.id === integrationId);
  if (!integration) return NextResponse.json({ error: "not_found" }, { status: 404 });
  return NextResponse.json(toolJwks(integration), { headers: { "content-type": "application/jwk-set+json", "cache-control": "public, max-age=300" } });
}
