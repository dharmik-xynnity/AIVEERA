import { NextResponse, type NextRequest } from "next/server";
import QRCode from "qrcode";
import { getDb } from "@/lib/db/store";

/** GET /api/certificates/{certificateNumber}/qr?format=png|svg — QR resolves to the official verification URL only. */
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const cert = (await getDb()).certificates.find((c) => c.certificateNumber === id.toUpperCase());
  if (!cert || cert.status === "draft") return NextResponse.json({ error: "not_found" }, { status: 404 });
  const url = `${cert.verificationUrl}?s=qr`;
  if (req.nextUrl.searchParams.get("format") === "svg") {
    const svg = await QRCode.toString(url, { type: "svg", margin: 1, errorCorrectionLevel: "M" });
    return new NextResponse(svg, { headers: { "content-type": "image/svg+xml", "cache-control": "public, max-age=86400" } });
  }
  const png = await QRCode.toBuffer(url, { margin: 1, width: 600, errorCorrectionLevel: "M" });
  return new NextResponse(new Uint8Array(png), { headers: { "content-type": "image/png", "cache-control": "public, max-age=86400" } });
}
