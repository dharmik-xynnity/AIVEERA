"use server";

import { revalidatePath } from "next/cache";
import { assertOrgPermission, getSession } from "@/lib/auth/session";
import { actorContext } from "@/lib/services/audit";
import { cancelSigning, issueSigned, remindSignatory, replaceSignatory, signAsMember } from "@/lib/services/signatures";
import type { ActionState } from "@/components/ui/client";

const ids = (form: FormData) => form.getAll("certId").map(String).filter(Boolean).slice(0, 5000);

function refresh() {
  revalidatePath("/app/signatures");
  revalidatePath("/app/certificates");
}

function signedMessage(r: { signed: unknown[]; issued: unknown[]; blocked: string | null }) {
  if (r.blocked) return `Signed ${r.signed.length}. ${r.blocked}`;
  return r.issued.length ? `Signed ${r.signed.length}. ${r.issued.length} certificate(s) are now issued.` : `Signed ${r.signed.length}. Waiting for the other signatories.`;
}

/** A team member signs certificates that wait for them (AV-77). */
export async function signAction(_: ActionState, form: FormData): Promise<ActionState> {
  try {
    const s = await getSession();
    if (!s?.org || s.user.role === "super_admin") throw new Error("Not authorized");
    const result = await signAsMember(await actorContext(s.user), s.org.id, String(form.get("signatoryId") ?? ""), ids(form), String(form.get("signature") ?? ""), form.get("save") === "on");
    refresh();
    return { ok: true, message: signedMessage(result) };
  } catch (e) {
    return { error: (e as Error).message };
  }
}

export async function remindSignatoryAction(signatoryId: string): Promise<ActionState> {
  try {
    const s = await assertOrgPermission("certificates.issue");
    const count = await remindSignatory(await actorContext(s.user), s.org.id, signatoryId);
    refresh();
    return { ok: true, message: `Reminder sent about ${count} certificate(s).` };
  } catch (e) {
    return { error: (e as Error).message };
  }
}

/** Puts another signatory in place of an unavailable one, on one certificate or on everything waiting for them. */
export async function replaceSignatoryAction(_: ActionState, form: FormData): Promise<ActionState> {
  try {
    const s = await assertOrgPermission("certificates.issue");
    const count = await replaceSignatory(await actorContext(s.user), s.org.id, String(form.get("from") ?? ""), String(form.get("to") ?? ""), ids(form));
    refresh();
    for (const id of ids(form)) revalidatePath(`/app/certificates/${id}`);
    return { ok: true, message: `Signatory replaced on ${count} certificate(s). The new signatory has been asked to sign.` };
  } catch (e) {
    return { error: (e as Error).message };
  }
}

/** Takes a certificate out of signing, back to draft. */
export async function cancelSigningAction(certId: string): Promise<ActionState> {
  try {
    const s = await assertOrgPermission("certificates.issue");
    await cancelSigning(await actorContext(s.user), s.org.id, certId);
    refresh();
    revalidatePath(`/app/certificates/${certId}`);
    return { ok: true, message: "Signing cancelled. The certificate is back in draft." };
  } catch (e) {
    return { error: (e as Error).message };
  }
}

/** Issues fully signed certificates that the plan's limit held back. */
export async function issueSignedAction(certIds: string[]): Promise<ActionState> {
  try {
    const s = await assertOrgPermission("certificates.issue");
    const r = await issueSigned(await actorContext(s.user), s.org.id, certIds.slice(0, 5000));
    refresh();
    if (r.blocked) return { error: r.blocked };
    return { ok: true, message: `${r.issued.length} certificate(s) issued.` };
  } catch (e) {
    return { error: (e as Error).message };
  }
}
