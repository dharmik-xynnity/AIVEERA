import { NextResponse, type NextRequest } from "next/server";
import { runExpiryReminders } from "@/lib/services/reminders";
import { safeEqual } from "@/lib/crypto";

/** Scheduled job endpoint — call daily with header `x-cron-secret: $CRON_SECRET`. */
export async function POST(req: NextRequest) {
  const secret = process.env.CRON_SECRET ?? "";
  const provided = req.headers.get("x-cron-secret") ?? "";
  if (!secret || !safeEqual(secret, provided)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const sent = await runExpiryReminders();
  return NextResponse.json({ ok: true, remindersSent: sent, ranAt: new Date().toISOString() });
}
