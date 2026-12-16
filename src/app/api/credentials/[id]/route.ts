import { NextResponse, type NextRequest } from "next/server";
import { getDb } from "@/lib/db/store";
import { getSession } from "@/lib/auth/session";
import { clientInfoFromHeaders, rateLimit } from "@/lib/security";
import { credentialAvailable, getOrCreateCredential, openBadgesEnabled } from "@/lib/credentials/service";

/**
 * GET /api/credentials/{certificateNumber}?format=json|jwt&download=1
 * The certificate's Open Badges 3.0 credential. Public like the PDF (recipients have no account); this URL is also
 * the credential's id. json (default): the OpenBadgeCredential; jwt: the signed VC-JWT that verifiers check.
 */
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const client = clientInfoFromHeaders(req.headers);
  if (!(await rateLimit(`credential:${client.ip}`, 30)).allowed) return NextResponse.json({ error: "rate_limited" }, { status: 429 });
  const db = await getDb();
  const cert = db.certificates.find((c) => c.certificateNumber === id.toUpperCase());
  if (!cert || !credentialAvailable(cert)) return NextResponse.json({ error: "not_found" }, { status: 404 });
  const org = db.organizations.find((o) => o.id === cert.organizationId)!;
  if (!openBadgesEnabled(db, org)) {
    // org users get a clear reason; the public just sees that there is no credential
    const session = await getSession();
    if (session?.org?.id === org.id) return NextResponse.json({ error: "plan_required", message: "Open Badges credentials require the Business plan or higher." }, { status: 403 });
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }
  const stored = await getOrCreateCredential(cert.id);
  if (!stored) return NextResponse.json({ error: "not_found" }, { status: 404 });
  const jwt = req.nextUrl.searchParams.get("format") === "jwt";
  const download = req.nextUrl.searchParams.get("download");
  const filename = `${cert.certificateNumber}-open-badge.${jwt ? "jwt" : "json"}`;
  return new NextResponse(jwt ? stored.jwt : JSON.stringify(stored.credential, null, 2), {
    headers: {
      "content-type": jwt ? "application/jwt; charset=utf-8" : "application/json; charset=utf-8",
      ...(download ? { "content-disposition": `attachment; filename="${filename}"` } : {}),
      "cache-control": "private, max-age=300",
      "access-control-allow-origin": "*",
    },
  });
}
