"use server";

import { revalidatePath } from "next/cache";
import { assertSuperAdmin } from "@/lib/auth/session";
import { setErrorResolved } from "@/lib/services/monitoring";

export async function setErrorResolvedAction(fingerprint: string, resolved: boolean) {
  await assertSuperAdmin();
  if (!/^[0-9a-f]{32}$/.test(fingerprint)) return { error: "Invalid issue." };
  await setErrorResolved(fingerprint, resolved);
  revalidatePath("/admin/health");
  return { ok: true };
}
