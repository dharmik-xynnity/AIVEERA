import { NextResponse, type NextRequest } from "next/server";
import { runRetention } from "@/lib/services/retention";
import { safeEqual } from "@/lib/crypto";

/** Scheduled job — call daily with header `x-cron-secret: $CRON_SECRET`. Applies the data retention settings. */
export async function POST(req: NextRequest) {
  const secret = process.env.CRON_SECRET ?? "";
  const provided = req.headers.get("x-cron-secret") ?? "";
  if (!secret || !safeEqual(secret, provided)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const result = await runRetention({ user: null, organizationId: null, client: null });
  return NextResponse.json({ ok: true, ...result });
}
