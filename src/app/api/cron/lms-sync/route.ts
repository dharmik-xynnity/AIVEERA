import { NextResponse, type NextRequest } from "next/server";
import { runLmsJob } from "@/lib/services/lms";
import { safeEqual } from "@/lib/crypto";

/**
 * Scheduled job endpoint (AV-79) — call every 15 minutes with header `x-cron-secret: $CRON_SECRET` when the built-in
 * scheduler is off. Reads completions from connected LMS sites and issues the certificates still missing.
 */
export async function POST(req: NextRequest) {
  const secret = process.env.CRON_SECRET ?? "";
  const provided = req.headers.get("x-cron-secret") ?? "";
  if (!secret || !safeEqual(secret, provided)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const summary = await runLmsJob();
  return NextResponse.json({ ok: true, summary, ranAt: new Date().toISOString() });
}
