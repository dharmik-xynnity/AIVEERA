import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { apiError, beginApi } from "@/lib/api";
import { mutate } from "@/lib/db/store";
import { mergeRecipients, publicRecipient } from "@/lib/services/directory";

const schema = z.object({
  primaryId: z.string().min(1),
  duplicateIds: z.array(z.string().min(1)).min(1),
});

export async function POST(req: NextRequest) {
  const gate = await beginApi(req, "certificates:write");
  if ("error" in gate && gate.error) return gate.error;
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return apiError(422, "validation_error", "Send primaryId and duplicateIds.");
  try {
    const result = await mutate((db) => mergeRecipients(db, gate.auth!.org.id, parsed.data.primaryId, parsed.data.duplicateIds));
    return NextResponse.json({ recipient: publicRecipient(result.primary), merged: result.merged }, { headers: gate.headers });
  } catch (e) {
    return apiError(409, "merge_failed", (e as Error).message);
  }
}
