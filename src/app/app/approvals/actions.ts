"use server";

import { revalidatePath } from "next/cache";
import { assertOrgPermission } from "@/lib/auth/session";
import { actorContext } from "@/lib/services/audit";
import { approveBatch, approveCertificate, rejectBatch, rejectCertificate } from "@/lib/services/approval-queue";
import type { ActionState } from "@/components/ui/client";

/** Approve or reject a single certificate or a bulk batch (AV-75). */
export async function decideApprovalAction(_: ActionState, form: FormData): Promise<ActionState> {
  const kind = String(form.get("kind") ?? "");
  const id = String(form.get("id") ?? "");
  const decision = String(form.get("decision") ?? "");
  const comment = String(form.get("comment") ?? "");
  let message: string;
  try {
    const s = await assertOrgPermission("certificates.approve");
    const ctx = await actorContext(s.user);
    if (kind === "batch") {
      if (decision === "approve") {
        const count = await approveBatch(ctx, s.org.id, id, comment);
        message = `Approved. Issuing ${count} certificates now.`;
      } else {
        const count = await rejectBatch(ctx, s.org.id, id, comment);
        message = `Rejected. ${count} certificates are back in draft.`;
      }
      revalidatePath(`/app/bulk/${id}`);
    } else {
      if (decision === "approve") {
        await approveCertificate(ctx, s.org.id, id, comment);
        message = "Approved. The certificate is issued.";
      } else {
        await rejectCertificate(ctx, s.org.id, id, comment);
        message = "Rejected. The certificate is back in draft.";
      }
      revalidatePath(`/app/certificates/${id}`);
    }
  } catch (e) {
    return { error: (e as Error).message };
  }
  revalidatePath("/app/approvals");
  revalidatePath("/app/certificates");
  return { ok: true, message };
}
