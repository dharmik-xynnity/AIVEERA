import { cache } from "react";
import { cookies, headers } from "next/headers";
import type { Locale } from "@/lib/types";
import { getSession } from "@/lib/auth/session";
import { textDictionary } from "./dictionaries";
import { makeTr, type Tr } from "./text";
import { DEFAULT_LOCALE, LOCALE_COOKIE, isLocale, localeFromHeader, makeTranslator, messagesFor } from "./index";

/** The visitor's language: their explicit choice (cookie), their profile, the browser's preference, then English. */
export async function getLocale(): Promise<Locale> {
  const jar = await cookies();
  const chosen = jar.get(LOCALE_COOKIE)?.value;
  if (isLocale(chosen)) return chosen;
  const session = await getSession().catch(() => null);
  if (isLocale(session?.user.locale)) return session.user.locale;
  return localeFromHeader((await headers()).get("accept-language")) ?? DEFAULT_LOCALE;
}

/** Interface text keyed by its English source (see text.ts), in the visitor's language. One per request. */
export const getTr = cache(async (): Promise<Tr> => makeTr(await textDictionary(await getLocale())));

export async function getT() {
  const locale = await getLocale();
  return { locale, t: makeTranslator(messagesFor(locale)) };
}
