import { NextResponse, type NextRequest } from "next/server";
import { applyRateLimit, apiError, authenticate, requireScope, apiActor } from "@/lib/api";
import { getDb } from "@/lib/db/store";
import { revokeCertificate, ServiceError, publicCertificatePayload } from "@/lib/services/certificates";

/** POST /api/v1/certificates/{certificateId}/revoke  { "reason": "...", "publicReason": true, "notify": false } */
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { auth, error } = await authenticate(req);
  if (error) return error;
  const denied = requireScope(auth, "certificates:write");
  if (denied) return denied;
  const rl = await applyRateLimit(req, auth);
  if (rl.error) return rl.error;
  const body = (await req.json().catch(() => ({}))) as { reason?: string; publicReason?: boolean; notify?: boolean };
  if (!body.reason || body.reason.trim().length < 5) return apiError(422, "validation_error", "A 'reason' of at least 5 characters is required.");
  const cert = (await getDb()).certificates.find((c) => c.certificateNumber === id.toUpperCase() && c.organizationId === auth!.org.id);
  if (!cert) return apiError(404, "not_found", "Certificate not found.");
  try {
    const r = await revokeCertificate(
      apiActor(auth!, rl.client),
      auth!.org.id, cert.id, body.reason.trim().slice(0, 500), body.publicReason ?? true, body.notify ?? false,
    );
    return NextResponse.json(publicCertificatePayload(r), { headers: rl.headers });
  } catch (e) {
    return apiError(e instanceof ServiceError ? 409 : 500, "revoke_failed", (e as Error).message);
  }
}
