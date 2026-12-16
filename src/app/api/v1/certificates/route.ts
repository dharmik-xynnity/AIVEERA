import { NextResponse, type NextRequest } from "next/server";
import { applyRateLimit, apiError, authenticate, requireScope, apiActor } from "@/lib/api";
import { getDb } from "@/lib/db/store";
import { certificateInputSchema, createCertificate, publicCertificatePayload, ServiceError } from "@/lib/services/certificates";
import { filterCertificates } from "@/lib/services/search";

/** GET /api/v1/certificates?status=&q=&page=&limit= — list certificates for the key's organization. */
export async function GET(req: NextRequest) {
  const { auth, error } = await authenticate(req);
  if (error) return error;
  const denied = requireScope(auth, "certificates:read");
  if (denied) return denied;
  const rl = await applyRateLimit(req, auth);
  if (rl.error) return rl.error;
  const sp = req.nextUrl.searchParams;
  const limit = Math.min(100, Math.max(1, Number(sp.get("limit") ?? 25)));
  const page = Math.max(1, Number(sp.get("page") ?? 1));
  const all = filterCertificates(await getDb(), auth!.org.id, { q: sp.get("q") ?? undefined, status: sp.get("status") ?? undefined, type: sp.get("type") ?? undefined }).filter((c) => c.status !== "draft");
  return NextResponse.json({
    data: all.slice((page - 1) * limit, page * limit).map(publicCertificatePayload),
    pagination: { page, limit, total: all.length, pages: Math.ceil(all.length / limit) },
  }, { headers: rl.headers });
}

/**
 * POST /api/v1/certificates — issue a certificate (certificates:write). When the organization requires approval
 * (AV-75), the certificate is created with status "pending_approval" and issued once someone approves it.
 */
export async function POST(req: NextRequest) {
  const { auth, error } = await authenticate(req);
  if (error) return error;
  const denied = requireScope(auth, "certificates:write");
  if (denied) return denied;
  const rl = await applyRateLimit(req, auth);
  if (rl.error) return rl.error;
  const body = await req.json().catch(() => null);
  if (!body) return apiError(400, "invalid_json", "Request body must be JSON.");
  const db = await getDb();
  const tpl = body.templateId ?? db.templates.find((t) => t.organizationId === auth!.org.id && t.status === "active")?.id;
  const parsed = certificateInputSchema.safeParse({ issuedAt: new Date().toISOString().slice(0, 10), issuerName: auth!.org.name, type: "custom", ...body, templateId: tpl });
  if (!parsed.success) {
    return NextResponse.json({ error: { code: "validation_error", message: "Invalid certificate data", details: parsed.error.issues.map((i) => ({ field: i.path.join("."), message: i.message })) } }, { status: 422 });
  }
  try {
    const cert = await createCertificate(
      apiActor(auth!, rl.client),
      auth!.org.id, parsed.data, { issue: body.issue !== false, sendEmail: body.sendEmail === true },
    );
    return NextResponse.json(publicCertificatePayload(cert), { status: 201, headers: rl.headers });
  } catch (e) {
    return apiError(e instanceof ServiceError ? 409 : 500, "issue_failed", (e as Error).message);
  }
}
