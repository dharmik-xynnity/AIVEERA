import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { apiError, beginApi } from "@/lib/api";
import { getDb, mutate } from "@/lib/db/store";
import { newId } from "@/lib/crypto";
import { publicGroup, saveGroupRecord } from "@/lib/services/directory";

const schema = z.object({
  name: z.string().trim().min(2).max(80),
  description: z.string().trim().max(300).optional().default(""),
  recipientIds: z.array(z.string()).optional().default([]),
  childGroupIds: z.array(z.string()).optional().default([]),
});

export async function GET(req: NextRequest) {
  const gate = await beginApi(req, "certificates:read");
  if ("error" in gate && gate.error) return gate.error;
  const data = (await getDb()).recipientGroups.filter((group) => group.organizationId === gate.auth!.org.id).map(publicGroup);
  return NextResponse.json({ data }, { headers: gate.headers });
}

export async function POST(req: NextRequest) {
  const gate = await beginApi(req, "certificates:write");
  if ("error" in gate && gate.error) return gate.error;
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return apiError(422, "validation_error", parsed.error.issues[0]?.message ?? "Invalid group.");
  try {
    const group = await mutate((db) => saveGroupRecord(db, gate.auth!.org.id, parsed.data, "", newId("grp")));
    return NextResponse.json(publicGroup(group), { status: 201, headers: gate.headers });
  } catch (e) {
    return apiError(409, "group_failed", (e as Error).message);
  }
}
