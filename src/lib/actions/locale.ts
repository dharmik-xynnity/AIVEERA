"use server";

import { cookies } from "next/headers";
import { getSession } from "@/lib/auth/session";
import { mutate } from "@/lib/db/store";
import { LOCALE_COOKIE, isLocale } from "@/lib/i18n";

/** Saves the interface language: a cookie for every visitor, and the profile for signed-in users (used on new devices). */
export async function setLocaleAction(locale: string) {
  if (!isLocale(locale)) return { ok: false };
  const jar = await cookies();
  jar.set(LOCALE_COOKIE, locale, { path: "/", maxAge: 60 * 60 * 24 * 365, sameSite: "lax", httpOnly: false });
  const session = await getSession();
  if (session) {
    await mutate((db) => {
      const user = db.users.find((u) => u.id === session.user.id);
      if (user) user.locale = locale;
    });
  }
  return { ok: true };
}
