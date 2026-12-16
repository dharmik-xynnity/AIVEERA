"use server";

import { revalidatePath } from "next/cache";
import { assertOrgPermission } from "@/lib/auth/session";
import { markBounced } from "@/lib/db/logs";

export async function markBouncedAction(form: FormData) {
  const s = await assertOrgPermission("reports.view");
  const id = String(form.get("id") ?? "");
  await markBounced(s.org.id, { id }, "Marked as bounced from the delivery log.");
  revalidatePath("/app/messages");
}
