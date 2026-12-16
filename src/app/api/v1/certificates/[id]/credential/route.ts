import { NextResponse, type NextRequest } from "next/server";
import { apiError, beginApi } from "@/lib/api";
import { getDb } from "@/lib/db/store";
import { effectiveStatus } from "@/lib/certificate/status";
import { credentialAvailable, getOrCreateCredential, openBadgesEnabled } from "@/lib/credentials/service";

/**
 * GET /api/v1/certificates/{certificateId}/credential — the Open Badges 3.0 credential (certificates:read).
 * Default: { certificateId, status, credential, jwt, keyId, signedAt }. ?format=jwt returns only the VC-JWT,
 * ?format=credential only the OpenBadgeCredential JSON.
 */
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { auth, headers, error } = await beginApi(req, "certificates:read");
  if (error) return error;
  const db = await getDb();
  if (!openBadgesEnabled(db, auth.org)) return apiError(403, "plan_required", "Open Badges credentials require the Business plan or higher.", headers);
  const cert = db.certificates.find((c) => c.certificateNumber === id.toUpperCase() && c.organizationId === auth.org.id);
  if (!cert) return apiError(404, "not_found", "Certificate not found.", headers);
  if (!credentialAvailable(cert)) return apiError(409, "not_issued", "Drafts have no credential. Issue the certificate first.", headers);
  const stored = await getOrCreateCredential(cert.id);
  if (!stored) return apiError(404, "not_found", "Credential not found.", headers);
  const format = req.nextUrl.searchParams.get("format");
  if (format === "jwt") return new NextResponse(stored.jwt, { headers: { ...headers, "content-type": "application/jwt; charset=utf-8" } });
  if (format === "credential") return NextResponse.json(stored.credential, { headers });
  return NextResponse.json({
    certificateId: cert.certificateNumber, status: effectiveStatus(cert), credential: stored.credential, jwt: stored.jwt, keyId: stored.keyId, signedAt: stored.createdAt,
  }, { headers });
}
