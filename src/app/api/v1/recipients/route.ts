import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { apiError, beginApi } from "@/lib/api";
import { getDb, mutate } from "@/lib/db/store";
import { newId } from "@/lib/crypto";
import { publicRecipient, saveRecipientRecord, type RecipientInput } from "@/lib/services/directory";

const schema = z.object({
  name: z.string().trim().min(2).max(120),
  email: z.string().trim().toLowerCase().email().nullable().optional(),
  phone: z.string().trim().max(40).nullable().optional(),
  externalId: z.string().trim().max(60).nullable().optional(),
  department: z.string().trim().max(80).nullable().optional(),
  program: z.string().trim().max(120).nullable().optional(),
});

function inputOf(data: z.infer<typeof schema>): RecipientInput {
  return {
    name: data.name,
    email: data.email || null,
    phone: data.phone || null,
    externalId: data.externalId || null,
    department: data.department || null,
    program: data.program || null,
  };
}

export async function GET(req: NextRequest) {
  const gate = await beginApi(req, "certificates:read");
  if ("error" in gate && gate.error) return gate.error;
  const db = await getDb();
  const q = (req.nextUrl.searchParams.get("q") ?? "").toLowerCase();
  const data = db.recipients
    .filter((recipient) => recipient.organizationId === gate.auth!.org.id)
    .filter((recipient) => !q || `${recipient.name} ${recipient.email ?? ""} ${recipient.externalId ?? ""}`.toLowerCase().includes(q))
    .map(publicRecipient);
  return NextResponse.json({ data }, { headers: gate.headers });
}

export async function POST(req: NextRequest) {
  const gate = await beginApi(req, "certificates:write");
  if ("error" in gate && gate.error) return gate.error;
  const body = await req.json().catch(() => null);
  const parsed = schema.safeParse(body);
  if (!parsed.success) return apiError(422, "validation_error", parsed.error.issues[0]?.message ?? "Invalid recipient.");
  try {
    const recipient = await mutate((db) => saveRecipientRecord(db, gate.auth!.org.id, inputOf(parsed.data), "", newId("rcp")));
    return NextResponse.json(publicRecipient(recipient), { status: 201, headers: gate.headers });
  } catch (e) {
    return apiError(409, "recipient_failed", (e as Error).message);
  }
}
