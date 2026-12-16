import { NextResponse, type NextRequest } from "next/server";
import { clientInfoFromHeaders, rateLimit } from "@/lib/security";
import { recordError } from "@/lib/services/monitoring";

/** POST /api/errors — browser crash reports from the error boundaries (rate-limited, size-limited). */
export async function POST(req: NextRequest) {
  const client = clientInfoFromHeaders(req.headers);
  if (!(await rateLimit(`errors:${client.ip}`, 20, 600_000)).allowed) return NextResponse.json({ ok: false }, { status: 429 });
  const text = await req.text();
  if (text.length > 20_000) return NextResponse.json({ ok: false }, { status: 413 });
  try {
    const body = JSON.parse(text) as { message?: unknown; stack?: unknown; path?: unknown; digest?: unknown };
    await recordError({
      kind: "client",
      message: String(body.message ?? "Unknown browser error").slice(0, 1000),
      stack: typeof body.stack === "string" ? body.stack.slice(0, 8000) : null,
      path: typeof body.path === "string" ? body.path.slice(0, 300) : null,
      digest: typeof body.digest === "string" ? body.digest.slice(0, 100) : null,
    });
  } catch {
    return NextResponse.json({ ok: false }, { status: 400 });
  }
  return NextResponse.json({ ok: true });
}
