import { NextResponse, type NextRequest } from "next/server";
import { safeEqual } from "@/lib/crypto";
import { endExpiredPlans, sendRenewalReminders, startScheduledPeriods } from "@/lib/services/razorpay";

/** Scheduled job — call hourly with header `x-cron-secret: $CRON_SECRET`. */
export async function POST(req: NextRequest) {
  const secret = process.env.CRON_SECRET ?? "";
  const provided = req.headers.get("x-cron-secret") ?? "";
  if (!secret || !safeEqual(secret, provided)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const started = await startScheduledPeriods();
  const reminders = await sendRenewalReminders();
  const ended = await endExpiredPlans();
  return NextResponse.json({ ok: true, started, reminders, ended, ranAt: new Date().toISOString() });
}
