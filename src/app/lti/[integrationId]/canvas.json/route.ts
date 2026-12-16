import { NextResponse } from "next/server";
import { getDb } from "@/lib/db/store";
import { canvasConfig } from "@/lib/lms/lti";

/** GET /lti/{integrationId}/canvas.json — Canvas developer key configuration ("Enter URL" / "Paste JSON") for this connection (AV-79). */
export async function GET(_req: Request, { params }: { params: Promise<{ integrationId: string }> }) {
  const { integrationId } = await params;
  const db = await getDb();
  const integration = (db.lmsIntegrations ?? []).find((i) => i.id === integrationId && i.platform === "canvas");
  if (!integration) return NextResponse.json({ error: "not_found" }, { status: 404 });
  return NextResponse.json(canvasConfig(integration), { headers: { "cache-control": "no-store" } });
}
