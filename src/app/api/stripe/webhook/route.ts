import { NextResponse, type NextRequest } from "next/server";
import { handleEvent, readEvent } from "@/lib/services/billing";
import { providerConfig } from "@/lib/services/payments";

/** Stripe events (configure this URL in Stripe → Developers → Webhooks). Only signed requests are accepted. */
export async function POST(req: NextRequest) {
  // accepted whichever provider new payments use: existing subscriptions stay with Stripe
  if (!(await providerConfig("stripe"))) return NextResponse.json({ error: "billing is not configured" }, { status: 404 });
  let event;
  try {
    event = await readEvent(await req.text(), req.headers.get("stripe-signature") ?? "");
  } catch {
    return NextResponse.json({ error: "invalid signature" }, { status: 400 });
  }
  // a failure answers 500, so Stripe delivers the event again later
  const applied = await handleEvent(event);
  return NextResponse.json({ received: true, applied });
}
