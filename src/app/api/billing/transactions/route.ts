import { NextResponse, type NextRequest } from "next/server";
import { getDb } from "@/lib/db/store";
import { billingViewer } from "@/lib/services/billing-access";
import { transactionsOf } from "@/lib/services/ledger";

const DATE = /^\d{4}-\d{2}-\d{2}$/;
/** A cell that a spreadsheet won't run as a formula. */
const cell = (v: unknown) => {
  let s = v === null || v === undefined ? "" : String(v);
  if (/^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/** Transactions as CSV (Settings → Transactions, Admin → Transactions). */
export async function GET(req: NextRequest) {
  const viewer = await billingViewer();
  if (!viewer) return NextResponse.json({ error: "Not authorized" }, { status: 401 });
  const q = req.nextUrl.searchParams;
  const from = DATE.test(q.get("from") ?? "") ? q.get("from")! : undefined;
  const to = DATE.test(q.get("to") ?? "") ? q.get("to")! : undefined;
  const kind = ["plan", "credits", "refund"].includes(q.get("kind") ?? "") ? q.get("kind")! : undefined;
  const org = viewer.admin ? q.get("org") || null : viewer.orgId;
  const rows = await transactionsOf(org, { from, to, kind, limit: 1000 });
  const db = await getDb();
  const header = ["Date", "Invoice number", "Organization", "Description", "Kind", "Provider", "Currency", "Subtotal", "Discount", "Tax", "Total", "Refunded", "Status", "Coupon", "Buyer GSTIN", "Tax lines", "Payment reference"];
  const lines = rows.map((t) => [
    t.createdAt.slice(0, 10), t.invoiceNumber, db.organizations.find((o) => o.id === t.organizationId)?.name ?? t.organizationId, t.description, t.kind, t.provider,
    t.currency, t.subtotal.toFixed(2), t.discount.toFixed(2), t.tax.toFixed(2), t.total.toFixed(2), t.refunded.toFixed(2), t.status, t.couponCode, t.buyer.gstin,
    t.taxLines.map((l) => `${l.name}: ${l.amount.toFixed(2)}`).join("; "), t.paymentRef,
  ].map(cell).join(","));
  return new NextResponse(`﻿${[header.join(","), ...lines].join("\r\n")}\r\n`, {
    headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="transactions-${new Date().toISOString().slice(0, 10)}.csv"`, "cache-control": "private, no-store" },
  });
}
