import { NextResponse, type NextRequest } from "next/server";
import { getDb, mutate } from "@/lib/db/store";
import { getSession } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/rbac";
import { renderCertificatePdf } from "@/lib/certificate/pdf";
import { clientInfoFromHeaders, rateLimit } from "@/lib/security";
import { recordAudit } from "@/lib/services/audit";
import { pdfSignerFor } from "@/lib/pdf-signing/service";
import { isIssued } from "@/lib/certificate/status";

/**
 * GET /api/certificates/{certificateNumber}/pdf
 * Public for issued certificates (recipients don't need an account). Drafts and certificates waiting for approval
 * require an authorized org user.
 * Non-valid certificates are watermarked (REVOKED / REPLACED / SUSPENDED).
 * Issued certificates are digitally signed (PAdES, AV-70); drafts are not, since nothing has been issued yet.
 */
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const client = clientInfoFromHeaders(req.headers);
  if (!(await rateLimit(`pdf:${client.ip}`, 30)).allowed) return NextResponse.json({ error: "rate_limited" }, { status: 429 });
  const db = await getDb();
  const cert = db.certificates.find((c) => c.certificateNumber === id.toUpperCase() || c.id === id);
  if (!cert) return NextResponse.json({ error: "not_found" }, { status: 404 });
  const session = await getSession();
  const isOrgUser = session?.org?.id === cert.organizationId && hasPermission(session.user, "certificates.download");
  const isAdmin = session?.user.role === "super_admin";
  if (!isIssued(cert) && !isOrgUser && !isAdmin) return NextResponse.json({ error: "not_found" }, { status: 404 });
  const org = db.organizations.find((o) => o.id === cert.organizationId)!;
  const bytes = await renderCertificatePdf(cert, org, { signer: !isIssued(cert) ? null : await pdfSignerFor(org) });
  await mutate((d) =>
    recordAudit(d, { user: session ? { id: session.user.id, name: session.user.name } : null, organizationId: cert.organizationId, client }, {
      action: "certificate.downloaded", entityType: "certificate", entityId: cert.id, certificateNumber: cert.certificateNumber,
      organizationId: cert.organizationId, metadata: { by: session ? "user" : "public" },
    }),
  );
  const disposition = req.nextUrl.searchParams.get("download") ? "attachment" : "inline";
  return new NextResponse(Buffer.from(bytes), {
    headers: {
      "content-type": "application/pdf",
      "content-disposition": `${disposition}; filename="${cert.certificateNumber}.pdf"`,
      "cache-control": "private, no-store",
    },
  });
}
