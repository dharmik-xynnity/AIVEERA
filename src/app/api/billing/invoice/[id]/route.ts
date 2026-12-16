import { NextResponse, type NextRequest } from "next/server";
import { getDb } from "@/lib/db/store";
import { billingViewer } from "@/lib/services/billing-access";
import { transactionById } from "@/lib/services/ledger";
import { invoicePdf } from "@/lib/services/invoice-pdf";

/** The invoice (or credit note) of a transaction, as a PDF. */
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const viewer = await billingViewer();
  if (!viewer) return NextResponse.json({ error: "Not authorized" }, { status: 401 });
  const tx = await transactionById((await params).id);
  if (!tx || (!viewer.admin && tx.organizationId !== viewer.orgId)) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const original = tx.refundOf ? await transactionById(tx.refundOf) : null;
  const pdf = await invoicePdf(tx, { platformName: (await getDb()).settings.platformName, original });
  const name = `${(tx.invoiceNumber ?? tx.id).replace(/[^A-Za-z0-9-]+/g, "-")}.pdf`;
  return new NextResponse(Buffer.from(pdf), {
    headers: {
      "content-type": "application/pdf",
      "content-disposition": `${req.nextUrl.searchParams.get("view") ? "inline" : "attachment"}; filename="${name}"`,
      "cache-control": "private, no-store",
    },
  });
}
