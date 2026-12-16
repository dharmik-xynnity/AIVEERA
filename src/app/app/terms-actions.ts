"use server";

import { revalidatePath } from "next/cache";
import { requireSession } from "@/lib/auth/session";
import { mutate } from "@/lib/db/store";
import { getClientInfo } from "@/lib/security";
import { actorContext, recordAudit } from "@/lib/services/audit";
import { acceptTerms, getLegalDocument } from "@/lib/services/legal";
import type { ActionState } from "@/components/ui/client";

/** The acceptance window (TermsGate): records that the signed-in user accepted this terms version. */
export async function acceptTermsAction(documentId: string, _: ActionState, fd: FormData): Promise<ActionState> {
  const { user } = await requireSession();
  if (fd.get("agree") !== "on") return { error: "Tick the box to confirm you have read and agree to the terms." };
  const client = await getClientInfo();
  if (!(await acceptTerms(user.id, documentId, "prompt", client))) {
    // a newer version was published while the window was open: show that one instead
    revalidatePath("/app", "layout");
    return { error: "These terms were just updated. Please review the new version." };
  }
  const doc = await getLegalDocument(documentId);
  const ctx = await actorContext(user);
  await mutate((d) => recordAudit(d, ctx, { action: "legal.terms_accepted", entityType: "legal_document", entityId: documentId, metadata: { version: doc?.version ?? null, source: "prompt" } }));
  revalidatePath("/app", "layout");
  return { ok: true };
}
