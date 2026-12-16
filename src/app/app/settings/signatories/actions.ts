"use server";

import { revalidatePath } from "next/cache";
import { assertOrgPermission } from "@/lib/auth/session";
import { mutate } from "@/lib/db/store";
import { actorContext } from "@/lib/services/audit";
import { deleteSignatoryTx, saveSignatoryTx } from "@/lib/services/signatures";
import type { ActionState } from "@/components/ui/client";

const str = (form: FormData, k: string, max = 300) => String(form.get(k) ?? "").trim().slice(0, max);

/** Adds or updates a signatory (AV-77). */
export async function saveSignatoryAction(_: ActionState, form: FormData): Promise<ActionState> {
  try {
    const s = await assertOrgPermission("org.manage");
    const ctx = await actorContext(s.user);
    const image = String(form.get("signature") ?? "");
    await mutate((db) => saveSignatoryTx(db, ctx, s.org.id, {
      id: str(form, "id", 40) || null,
      name: str(form, "name", 120),
      designation: str(form, "designation", 120),
      email: str(form, "email", 200) || null,
      userId: str(form, "userId", 40) || null,
      signatureImage: image || null,
      keepImage: form.get("keepImage") === "1",
      active: form.get("active") === "on",
    }));
  } catch (e) {
    return { error: (e as Error).message };
  }
  revalidatePath("/app/settings/signatories");
  revalidatePath("/app/signatures");
  return { ok: true, message: "Signatory saved." };
}

export async function deleteSignatoryAction(id: string): Promise<ActionState> {
  try {
    const s = await assertOrgPermission("org.manage");
    const ctx = await actorContext(s.user);
    await mutate((db) => deleteSignatoryTx(db, ctx, s.org.id, id));
  } catch (e) {
    return { error: (e as Error).message };
  }
  revalidatePath("/app/settings/signatories");
  return { ok: true, message: "Signatory removed." };
}
