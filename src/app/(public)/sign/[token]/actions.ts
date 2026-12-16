"use server";

import { getClientInfo, rateLimit } from "@/lib/security";
import { signWithLink } from "@/lib/services/signatures";
import type { ActionState } from "@/components/ui/client";

/** A signatory without an account signs through the link they were emailed (AV-77). */
export async function signWithLinkAction(_: ActionState, form: FormData): Promise<ActionState> {
  const client = await getClientInfo();
  const limit = await rateLimit(`sign-link:${client.ip}`, 10, 60_000);
  if (!limit.allowed) return { error: "Too many attempts. Wait a minute." };
  try {
    const certIds = form.getAll("certId").map(String).filter(Boolean).slice(0, 5000);
    const result = await signWithLink({ user: null, organizationId: null, client }, String(form.get("token") ?? ""), certIds, String(form.get("signature") ?? ""), form.get("save") === "on");
    if (result.blocked) return { ok: true, message: `Thank you. You signed ${result.signed.length} certificate(s); the organization will issue them shortly.` };
    return {
      ok: true,
      message: result.issued.length
        ? `Thank you. You signed ${result.signed.length} certificate(s); ${result.issued.length} are now issued.`
        : `Thank you. You signed ${result.signed.length} certificate(s). They are issued once the other signatories have signed.`,
    };
  } catch (e) {
    return { error: (e as Error).message };
  }
}
