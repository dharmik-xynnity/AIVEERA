import { NextResponse } from "next/server";
import { getDb } from "@/lib/db/store";

export async function GET() {
  const started = Date.now();
  const db = await getDb();
  return NextResponse.json({
    status: "ok",
    service: "aiveera",
    version: "1.0.0",
    checks: { datastore: { status: "ok", certificates: db.certificates.length, latencyMs: Date.now() - started } },
    time: new Date().toISOString(),
  });
}
