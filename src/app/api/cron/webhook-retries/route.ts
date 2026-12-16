import { NextResponse, type NextRequest } from "next/server";
import { safeEqual } from "@/lib/crypto";
import { retryDueWebhooks } from "@/lib/services/webhooks";

/** Scheduled job — call every minute with header `x-cron-secret: $CRON_SECRET`. */
export async function POST(req: NextRequest) {
  const secret = process.env.CRON_SECRET ?? "";
  const provided = req.headers.get("x-cron-secret") ?? "";
  if (!secret || !safeEqual(secret, provided)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const retried = await retryDueWebhooks();
  return NextResponse.json({ ok: true, retried, ranAt: new Date().toISOString() });
}
