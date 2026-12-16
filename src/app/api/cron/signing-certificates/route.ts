import { NextResponse, type NextRequest } from "next/server";
import { safeEqual } from "@/lib/crypto";
import { runSigningCertificateReminders } from "@/lib/pdf-signing/service";

/** Scheduled job — call daily with header `x-cron-secret: $CRON_SECRET` (when AIVEERA_SCHEDULER=off). */
export async function POST(req: NextRequest) {
  const secret = process.env.CRON_SECRET ?? "";
  const provided = req.headers.get("x-cron-secret") ?? "";
  if (!secret || !safeEqual(secret, provided)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const result = await runSigningCertificateReminders();
  return NextResponse.json({ ok: true, result, ranAt: new Date().toISOString() });
}
