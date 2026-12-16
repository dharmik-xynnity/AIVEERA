import { NextResponse, type NextRequest } from "next/server";
import { sha256 } from "@/lib/crypto";
import { providerConfig } from "@/lib/services/payments";
import { handleRazorpayEvent, readRazorpayEvent } from "@/lib/services/razorpay";

/** Razorpay events (configure this URL in Razorpay → Account & Settings → Webhooks). Only signed requests are accepted. */
export async function POST(req: NextRequest) {
  if (!(await providerConfig("razorpay"))) return NextResponse.json({ error: "billing is not configured" }, { status: 404 });
  const payload = await req.text();
  const event = await readRazorpayEvent(payload, req.headers.get("x-razorpay-signature") ?? "");
  if (!event) return NextResponse.json({ error: "invalid signature" }, { status: 400 });
  // a failure answers 500, so Razorpay delivers the event again later; the id comes from the signed body
  const applied = await handleRazorpayEvent(`rzp_${sha256(payload)}`, event);
  return NextResponse.json({ received: true, applied });
}
