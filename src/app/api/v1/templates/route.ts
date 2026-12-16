import { NextResponse, type NextRequest } from "next/server";
import { beginApi } from "@/lib/api";
import { getDb } from "@/lib/db/store";

export async function GET(req: NextRequest) {
  const gate = await beginApi(req, "certificates:read");
  if ("error" in gate && gate.error) return gate.error;
  const data = (await getDb()).templates
    .filter((template) => template.organizationId === gate.auth!.org.id)
    .map((template) => ({
      id: template.id,
      name: template.name,
      type: template.type,
      description: template.description,
      status: template.status,
      version: template.version,
      updatedAt: template.updatedAt,
    }));
  return NextResponse.json({ data }, { headers: gate.headers });
}
