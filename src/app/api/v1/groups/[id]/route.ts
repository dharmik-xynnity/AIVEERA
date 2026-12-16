import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { apiError, beginApi } from "@/lib/api";
import { getDb, mutate } from "@/lib/db/store";
import { publicGroup, saveGroupRecord } from "@/lib/services/directory";

const schema = z.object({
  name: z.string().trim().min(2).max(80),
  description: z.string().trim().max(300).optional().default(""),
  recipientIds: z.array(z.string()).optional().default([]),
  childGroupIds: z.array(z.string()).optional().default([]),
});

export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const gate = await beginApi(req, "certificates:read");
  if ("error" in gate && gate.error) return gate.error;
  const { id } = await ctx.params;
  const group = (await getDb()).recipientGroups.find((item) => item.id === id && item.organizationId === gate.auth!.org.id);
  if (!group) return apiError(404, "not_found", "Group not found.");
  return NextResponse.json(publicGroup(group), { headers: gate.headers });
}

export async function PATCH(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const gate = await beginApi(req, "certificates:write");
  if ("error" in gate && gate.error) return gate.error;
  const { id } = await ctx.params;
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return apiError(422, "validation_error", parsed.error.issues[0]?.message ?? "Invalid group.");
  try {
    const group = await mutate((db) => saveGroupRecord(db, gate.auth!.org.id, parsed.data, id, id));
    return NextResponse.json(publicGroup(group), { headers: gate.headers });
  } catch (e) {
    return apiError(409, "group_failed", (e as Error).message);
  }
}

export async function DELETE(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const gate = await beginApi(req, "certificates:write");
  if ("error" in gate && gate.error) return gate.error;
  const { id } = await ctx.params;
  const removed = await mutate((db) => {
    const index = db.recipientGroups.findIndex((group) => group.id === id && group.organizationId === gate.auth!.org.id);
    if (index < 0) return false;
    db.recipientGroups.splice(index, 1);
    for (const group of db.recipientGroups) group.childGroupIds = (group.childGroupIds ?? []).filter((childId) => childId !== id);
    return true;
  });
  if (!removed) return apiError(404, "not_found", "Group not found.");
  return NextResponse.json({ deleted: true }, { headers: gate.headers });
}
