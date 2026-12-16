"use server";

import { revalidatePath } from "next/cache";
import { assertSuperAdmin } from "@/lib/auth/session";
import { actorContext } from "@/lib/services/audit";
import { eraseDeletedOrganization, restoreDeletedItem, RestoreError } from "@/lib/services/deleted-items";
import type { ActionState } from "@/components/ui/client";

export async function restoreDeletedItemAction(table: string, id: string): Promise<ActionState> {
  const { user } = await assertSuperAdmin();
  const ctx = await actorContext(user);
  try {
    const res = await restoreDeletedItem(table, id, ctx);
    revalidatePath("/admin", "layout");
    const extra = res.restoredDependents > 0 ? ` (+${res.restoredDependents} related record${res.restoredDependents === 1 ? "" : "s"})` : "";
    return { ok: true, message: `Restored${extra}.` };
  } catch (e) {
    return { error: e instanceof RestoreError || e instanceof Error ? e.message : "Could not restore record." };
  }
}

export async function eraseDeletedOrganizationAction(orgId: string, typedName: string): Promise<ActionState> {
  const { user } = await assertSuperAdmin();
  if (!typedName.trim()) {
    return { error: "Organization name did not match." };
  }
  const ctx = await actorContext(user);
  try {
    const res = await eraseDeletedOrganization(orgId, ctx, typedName);
    revalidatePath("/admin", "layout");
    return { ok: true, message: `Removed "${res.orgName}" for good and anonymized its logs.` };
  } catch (e) {
    return { error: e instanceof RestoreError || e instanceof Error ? e.message : "Could not remove organization." };
  }
}
