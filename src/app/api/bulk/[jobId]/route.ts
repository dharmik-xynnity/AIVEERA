import { NextResponse, type NextRequest } from "next/server";
import { getSession } from "@/lib/auth/session";
import { getDb } from "@/lib/db/store";
import { getJob } from "@/lib/services/bulk";
import { renderBulkPdf } from "@/lib/certificate/pdf";
import { effectiveStatus, isIssued } from "@/lib/certificate/status";
import { pdfSignerFor } from "@/lib/pdf-signing/service";

export async function GET(req: NextRequest, { params }: { params: Promise<{ jobId: string }> }) {
  const { jobId } = await params;
  const s = await getSession();
  if (!s?.org) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const job = await getJob(s.org.id, jobId);
  if (!job) return NextResponse.json({ error: "not_found" }, { status: 404 });
  const format = req.nextUrl.searchParams.get("format");
  if (!format) return NextResponse.json(job);

  const db = await getDb();
  const certs = job.certificateIds.map((id) => db.certificates.find((c) => c.id === id)).filter(Boolean) as typeof db.certificates;
  if (format === "csv") {
    const lines = ["certificate_id,recipient_name,recipient_email,status,verification_url", ...certs.map((c) => [c.certificateNumber, `"${c.recipientName.replace(/"/g, '""')}"`, c.recipientEmail ?? "", effectiveStatus(c), c.verificationUrl].join(","))];
    return new NextResponse(lines.join("\n"), { headers: { "content-type": "text/csv", "content-disposition": `attachment; filename="batch-${job.id}.csv"` } });
  }
  if (format === "pdf") {
    const org = s.org;
    const items = certs.slice(0, 1000);
    // one signature covers the whole batch; a batch that still holds drafts or unapproved certificates is not signed
    const signer = items.length && items.every((c) => isIssued(c)) ? await pdfSignerFor(org) : null;
    const bytes = await renderBulkPdf(items.map((cert) => ({ cert, org })), { signer });
    return new NextResponse(Buffer.from(bytes), { headers: { "content-type": "application/pdf", "content-disposition": `attachment; filename="batch-${job.id}.pdf"` } });
  }
  return NextResponse.json({ error: "bad_format" }, { status: 400 });
}
