import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { apiError, beginApi } from "@/lib/api";
import { markBounced } from "@/lib/db/logs";

const schema = z.object({
  messageId: z.string().optional(),
  email: z.string().trim().toLowerCase().email().optional(),
}).refine((value) => value.messageId || value.email, { message: "Send messageId or email." });

/** Provider callback. Marks a captured or sent message as bounced. */
export async function POST(req: NextRequest) {
  const gate = await beginApi(req, "certificates:write");
  if ("error" in gate && gate.error) return gate.error;
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return apiError(422, "validation_error", "Send messageId or email.");
  const updated = await markBounced(
    gate.auth!.org.id, parsed.data.messageId ? { id: parsed.data.messageId } : { email: parsed.data.email }, `Bounced at ${new Date().toISOString()}`);
  return NextResponse.json({ bounced: updated }, { headers: gate.headers });
}
