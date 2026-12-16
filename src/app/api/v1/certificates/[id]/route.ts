import { NextResponse, type NextRequest } from "next/server";
import { applyRateLimit, apiError, authenticate, requireScope } from "@/lib/api";
import { getDb } from "@/lib/db/store";
import { effectiveStatus } from "@/lib/certificate/status";

/** GET /api/v1/certificates/{certificateId} — full record for the key's own organization (certificates:read). */
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { auth, error } = await authenticate(req);
  if (error) return error;
  const denied = requireScope(auth, "certificates:read");
  if (denied) return denied;
  const rl = await applyRateLimit(req, auth);
  if (rl.error) return rl.error;
  const c = (await getDb()).certificates.find((x) => x.certificateNumber === id.toUpperCase() && x.organizationId === auth!.org.id);
  if (!c) return apiError(404, "not_found", "Certificate not found.");
  return NextResponse.json({
    certificateId: c.certificateNumber, status: effectiveStatus(c), recipient: { name: c.recipientName, email: c.recipientEmail, externalId: c.recipientExternalId },
    title: c.title, description: c.description, type: c.type, courseName: c.courseName, courseDuration: c.courseDuration, grade: c.grade, credentialLevel: c.credentialLevel,
    metadata: c.metadata, issuer: { name: c.issuerName, designation: c.issuerDesignation }, issuedAt: c.issuedAt, expiresAt: c.expiresAt,
    revokedAt: c.revokedAt, revocationReason: c.revocationReason, verificationUrl: c.verificationUrl, pdfUrl: `${c.verificationUrl.replace("/verify/", "/api/certificates/")}/pdf`,
    fingerprint: c.certificateHash, verificationCount: c.verificationCount, createdAt: c.createdAt,
  }, { headers: rl.headers });
}
