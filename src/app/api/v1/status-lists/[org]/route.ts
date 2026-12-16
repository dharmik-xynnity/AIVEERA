import { NextResponse, type NextRequest } from "next/server";
import { getDb } from "@/lib/db/store";
import { clientInfoFromHeaders, rateLimit } from "@/lib/security";
import { signedStatusList } from "@/lib/credentials/status-list";

/**
 * GET /api/v1/status-lists/{organizationId} — public W3C Bitstring Status List (revocation) for an organization's
 * Open Badges credentials, signed as a VC-JWT with the organization key. ?format=json returns the unsigned list.
 */
export async function GET(req: NextRequest, { params }: { params: Promise<{ org: string }> }) {
  const { org: ref } = await params;
  const client = clientInfoFromHeaders(req.headers);
  if (!(await rateLimit(`status-list:${client.ip}`, 120)).allowed) return NextResponse.json({ error: "rate_limited" }, { status: 429 });
  const db = await getDb();
  const org = db.organizations.find((o) => o.id === ref || o.slug === ref);
  const list = org && signedStatusList(db, org);
  if (!list) return NextResponse.json({ error: "not_found" }, { status: 404 });
  const json = req.nextUrl.searchParams.get("format") === "json";
  return new NextResponse(json ? JSON.stringify(list.credential, null, 2) : list.jwt, {
    headers: {
      "content-type": json ? "application/json; charset=utf-8" : "application/jwt; charset=utf-8",
      "cache-control": "public, max-age=60",
      "access-control-allow-origin": "*",
    },
  });
}
