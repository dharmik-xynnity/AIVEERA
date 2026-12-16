import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { apiError, beginApi } from "@/lib/api";
import { getDb, mutate } from "@/lib/db/store";
import { deleteRecipients, publicRecipient, saveRecipientRecord } from "@/lib/services/directory";

const schema = z.object({
  name: z.string().trim().min(2).max(120),
  email: z.string().trim().toLowerCase().email().nullable().optional(),
  phone: z.string().trim().max(40).nullable().optional(),
  externalId: z.string().trim().max(60).nullable().optional(),
  department: z.string().trim().max(80).nullable().optional(),
  program: z.string().trim().max(120).nullable().optional(),
});

export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const gate = await beginApi(req, "certificates:read");
  if ("error" in gate && gate.error) return gate.error;
  const { id } = await ctx.params;
  const recipient = (await getDb()).recipients.find((item) => item.id === id && item.organizationId === gate.auth!.org.id);
  if (!recipient) return apiError(404, "not_found", "Recipient not found.");
  return NextResponse.json(publicRecipient(recipient), { headers: gate.headers });
}

export async function PATCH(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const gate = await beginApi(req, "certificates:write");
  if ("error" in gate && gate.error) return gate.error;
  const { id } = await ctx.params;
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return apiError(422, "validation_error", parsed.error.issues[0]?.message ?? "Invalid recipient.");
  try {
    const recipient = await mutate((db) => saveRecipientRecord(db, gate.auth!.org.id, {
      name: parsed.data.name,
      email: parsed.data.email || null,
      phone: parsed.data.phone || null,
      externalId: parsed.data.externalId || null,
      department: parsed.data.department || null,
      program: parsed.data.program || null,
    }, id, id));
    return NextResponse.json(publicRecipient(recipient), { headers: gate.headers });
  } catch (e) {
    return apiError(409, "recipient_failed", (e as Error).message);
  }
}

export async function DELETE(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const gate = await beginApi(req, "certificates:write");
  if ("error" in gate && gate.error) return gate.error;
  const { id } = await ctx.params;
  try {
    await mutate((db) => deleteRecipients(db, gate.auth!.org.id, [id]));
    return NextResponse.json({ deleted: true }, { headers: gate.headers });
  } catch (e) {
    return apiError(404, "not_found", (e as Error).message);
  }
}
