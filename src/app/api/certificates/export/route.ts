import { NextResponse, type NextRequest } from "next/server";
import { getDb } from "@/lib/db/store";
import { getSession } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/rbac";
import { effectiveStatus } from "@/lib/certificate/status";
import { filterCertificates, filtersFromParams } from "@/lib/services/search";

function csvCell(v: unknown) {
  const s = v === null || v === undefined ? "" : String(v);
  const safe = /^[=+\-@]/.test(s) ? `'${s}` : s; // CSV injection protection
  return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

export async function GET(req: NextRequest) {
  const s = await getSession();
  if (!s) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const admin = s.user.role === "super_admin";
  if (!admin && (!s.org || !hasPermission(s.user, "certificates.view"))) return NextResponse.json({ error: "forbidden" }, { status: 403 });
  const db = await getDb();
  const sp = Object.fromEntries(req.nextUrl.searchParams);
  const list = filterCertificates(db, admin ? null : s.org!.id, filtersFromParams(sp));
  const orgName = new Map(db.organizations.map((o) => [o.id, o.name]));
  const header = ["certificate_id", "status", "recipient_name", "recipient_email", "recipient_id", "title", "type", "issuer", "organization", "issued_at", "expires_at", "verification_count", "verification_url", "fingerprint", "created_at"];
  const rows = list.map((c) => [
    c.certificateNumber, effectiveStatus(c), c.recipientName, c.recipientEmail, c.recipientExternalId, c.title, c.type, c.issuerName,
    orgName.get(c.organizationId), c.issuedAt, c.expiresAt, c.verificationCount, c.verificationUrl, c.certificateHash, c.createdAt,
  ]);
  const csv = [header, ...rows].map((r) => r.map(csvCell).join(",")).join("\n");
  return new NextResponse(csv, {
    headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="certificates-${new Date().toISOString().slice(0, 10)}.csv"` },
  });
}
