"use server";

import { getSession } from "@/lib/auth/session";
import { markNotificationsRead } from "@/lib/services/notifications";

/** Marks the signed-in user's in-app messages as read when they open the notifications menu (AV-75). */
export async function markNotificationsReadAction() {
  const s = await getSession();
  if (!s?.org) return;
  await markNotificationsRead(s.user.id, s.org.id);
}
