import { NextResponse, type NextRequest } from "next/server";
import { applyRateLimit, authenticate } from "@/lib/api";
import { clientInfoFromHeaders } from "@/lib/security";
import { publicVerificationPayload, verifyCertificate } from "@/lib/services/verification";

/**
 * GET /api/v1/certificates/{certificateId}/verify
 * Public verification endpoint (SRS §24). Anonymous calls are rate limited per IP;
 * API keys with the verify:read scope get higher limits.
 */
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { auth, error } = await authenticate(req);
  if (error) return error;
  const rl = await applyRateLimit(req, auth);
  if (rl.error) return rl.error;
  const outcome = await verifyCertificate(id, "api", { ...clientInfoFromHeaders(req.headers), device: "desktop" }, { skipRateLimit: true });
  const body = publicVerificationPayload(outcome);
  const status = outcome.certificate ? 200 : 404;
  return NextResponse.json(body, { status, headers: { ...rl.headers, "cache-control": "no-store" } });
}
