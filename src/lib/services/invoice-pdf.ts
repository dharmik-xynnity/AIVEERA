import fs from "node:fs";
import path from "node:path";
import fontkit from "@pdf-lib/fontkit";
import { PDFDocument, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import { GST_STATES, type Party, type Transaction } from "@/lib/services/ledger";
import { formatDate, formatMoney } from "@/lib/utils";

/**
 * A transaction as a PDF: a (tax) invoice for a payment, a credit note for a refund. Noto Sans is embedded so the
 * rupee sign and accented names print.
 */

const fontFile = (subset: string, weight: number) => path.join(process.cwd(), "node_modules", "@fontsource", "noto-sans", "files", `noto-sans-${subset}-${weight}-normal.woff`);
const files = new Map<string, Buffer>();
const read = (file: string) => {
  let b = files.get(file);
  if (!b) { b = fs.readFileSync(file); files.set(file, b); }
  return b;
};

interface Fonts { regular: [PDFFont, PDFFont]; bold: [PDFFont, PDFFont] }
const LATIN = /^[\x20-\x7E -ÿ–—‘’“”•…]$/;

/** Splits text into runs drawn with the latin font, or the latin-ext one (₹, other accented letters). */
function runs(text: string, pair: [PDFFont, PDFFont]) {
  const out: { font: PDFFont; text: string }[] = [];
  for (const ch of text) {
    const font = LATIN.test(ch) ? pair[0] : pair[1];
    const last = out[out.length - 1];
    if (last?.font === font) last.text += ch;
    else out.push({ font, text: ch });
  }
  return out;
}

const ink = rgb(0.06, 0.09, 0.16), muted = rgb(0.4, 0.45, 0.52), line = rgb(0.85, 0.87, 0.9), brand = rgb(0.15, 0.3, 0.85);

class Writer {
  constructor(private page: PDFPage, private fonts: Fonts) {}
  width(text: string, size: number, bold = false) {
    return runs(text, bold ? this.fonts.bold : this.fonts.regular).reduce((w, r) => w + r.font.widthOfTextAtSize(r.text, size), 0);
  }
  text(text: string, x: number, y: number, size = 9, opts: { bold?: boolean; color?: ReturnType<typeof rgb>; align?: "left" | "right" } = {}) {
    let cx = opts.align === "right" ? x - this.width(text, size, opts.bold) : x;
    for (const r of runs(text, opts.bold ? this.fonts.bold : this.fonts.regular)) {
      this.page.drawText(r.text, { x: cx, y, size, font: r.font, color: opts.color ?? ink });
      cx += r.font.widthOfTextAtSize(r.text, size);
    }
  }
  /** Wraps text to a width; returns the y below it. */
  para(text: string, x: number, y: number, maxWidth: number, size = 9, opts: { bold?: boolean; color?: ReturnType<typeof rgb> } = {}) {
    for (const raw of text.split(/\n/)) {
      let lineText = "";
      for (const word of raw.split(/\s+/)) {
        const next = lineText ? `${lineText} ${word}` : word;
        if (this.width(next, size, opts.bold) > maxWidth && lineText) {
          this.text(lineText, x, y, size, opts);
          y -= size + 4;
          lineText = word;
        } else lineText = next;
      }
      if (lineText) { this.text(lineText, x, y, size, opts); y -= size + 4; }
    }
    return y;
  }
  rule(x1: number, x2: number, y: number) {
    this.page.drawLine({ start: { x: x1, y }, end: { x: x2, y }, thickness: 0.7, color: line });
  }
}

function partyLines(p: Party): string[] {
  const out = [p.name || "—"];
  if (p.address) out.push(p.address);
  if (p.state && GST_STATES[p.state]) out.push(`${GST_STATES[p.state]} (state code ${p.state})`);
  else if (p.country && p.country !== "IN") out.push(p.country);
  if (p.gstin) out.push(`GSTIN: ${p.gstin}`);
  if (p.email) out.push(p.email);
  return out;
}

export async function invoicePdf(tx: Transaction, opts: { platformName: string; original?: Transaction | null }): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  const fonts: Fonts = {
    regular: [await doc.embedFont(read(fontFile("latin", 400)), { subset: true }), await doc.embedFont(read(fontFile("latin-ext", 400)), { subset: true })],
    bold: [await doc.embedFont(read(fontFile("latin", 700)), { subset: true }), await doc.embedFont(read(fontFile("latin-ext", 700)), { subset: true })],
  };
  const page = doc.addPage([595.28, 841.89]); // A4
  const w = new Writer(page, fonts);
  const L = 48, R = 547;
  const refund = tx.kind === "refund";
  const taxInvoice = Boolean(tx.seller.gstin) && tx.tax > 0;
  const title = refund ? "CREDIT NOTE" : taxInvoice ? "TAX INVOICE" : "INVOICE";
  doc.setTitle(`${title} ${tx.invoiceNumber ?? tx.id}`);
  doc.setAuthor(tx.seller.name || opts.platformName);

  let y = 790;
  w.text(tx.seller.name || opts.platformName, L, y, 16, { bold: true, color: brand });
  w.text(title, R, y, 16, { bold: true, align: "right" });
  y -= 18;
  const sellerBottom = w.para(partyLines({ ...tx.seller, name: "" }).slice(1).join("\n") || " ", L, y, 260, 9, { color: muted });
  const meta: [string, string][] = [
    [refund ? "Credit note no." : "Invoice no.", tx.invoiceNumber ?? tx.id],
    ["Date", formatDate(tx.createdAt.slice(0, 10))],
  ];
  if (refund && opts.original) meta.push(["Against invoice", opts.original.invoiceNumber ?? opts.original.id]);
  if (tx.buyer.state && taxInvoice) meta.push(["Place of supply", `${GST_STATES[tx.buyer.state] ?? tx.buyer.state} (${tx.buyer.state})`]);
  let my = y;
  for (const [k, v] of meta) {
    w.text(k, 400, my, 9, { color: muted });
    w.text(v, R, my, 9, { bold: true, align: "right" });
    my -= 14;
  }
  y = Math.min(sellerBottom, my) - 14;
  if (tx.provider === "sandbox") {
    page.drawRectangle({ x: L, y: y - 6, width: R - L, height: 22, color: rgb(1, 0.95, 0.85) });
    w.text("SANDBOX: NOTHING WAS CHARGED. This document only shows how invoices look.", L + 8, y + 1, 9, { bold: true, color: rgb(0.6, 0.35, 0) });
    y -= 30;
  }

  w.text(refund ? "Credited to" : "Billed to", L, y, 8, { bold: true, color: muted });
  y -= 14;
  y = w.para(partyLines(tx.buyer).join("\n"), L, y, 300, 10) - 16;

  // items
  w.rule(L, R, y + 10);
  w.text("Description", L, y, 9, { bold: true, color: muted });
  w.text("Amount", R, y, 9, { bold: true, color: muted, align: "right" });
  y -= 8;
  w.rule(L, R, y);
  y -= 16;
  const descBottom = w.para(tx.description, L, y, 360, 10);
  w.text(formatMoney(tx.subtotal, tx.currency), R, y, 10, { align: "right" });
  y = descBottom - 6;
  w.rule(L, R, y);
  y -= 18;

  const rows: [string, number, boolean?][] = [["Subtotal", tx.subtotal]];
  if (tx.discount) rows.push([tx.couponCode ? `Discount (${tx.couponCode})` : "Discount and credit", -tx.discount]);
  if (tx.taxLines.length) rows.push(["Taxable value", Math.round((tx.subtotal - tx.discount) * 100) / 100]);
  for (const l of tx.taxLines) rows.push([l.name, l.amount]);
  rows.push([refund ? "Total credited" : "Total", tx.total, true]);
  if (!refund && tx.refunded) rows.push(["Refunded", -tx.refunded]);
  for (const [label, amount, strong] of rows) {
    if (strong) { w.rule(330, R, y + 12); }
    w.text(label, 340, y, strong ? 11 : 9.5, { bold: strong, color: strong ? ink : muted });
    w.text(formatMoney(amount, tx.currency), R, y, strong ? 11 : 9.5, { bold: strong, align: "right" });
    y -= strong ? 20 : 15;
  }

  y -= 10;
  const paidWith = tx.provider === "stripe" ? "Stripe" : tx.provider === "razorpay" ? "Razorpay" : tx.provider === "manual" ? "Manual / Bank transfer" : "Sandbox";
  const status = { paid: "Paid", refunded: "Refunded", partially_refunded: "Partly refunded", disputed: "Disputed", dispute_lost: "Dispute lost" }[tx.status];
  y = w.para(`${refund ? "Refunded through" : "Paid through"} ${paidWith}${tx.paymentRef ? ` · payment ${tx.paymentRef}` : ""}${refund ? "" : ` · ${status}`}`, L, y, R - L, 9, { color: muted });
  if (taxInvoice && !tx.taxLines.some((l) => l.name.startsWith("IGST"))) y = w.para("Intra-state supply: CGST and SGST.", L, y, R - L, 9, { color: muted });
  if (!tx.taxLines.length && tx.buyer.country && tx.buyer.country !== "IN" && tx.seller.gstin) y = w.para("Export of services: supply without payment of GST.", L, y, R - L, 9, { color: muted });

  w.rule(L, R, 70);
  w.text("This is a computer-generated document and needs no signature.", L, 56, 8, { color: muted });
  w.text(opts.platformName, R, 56, 8, { color: muted, align: "right" });
  return doc.save();
}
