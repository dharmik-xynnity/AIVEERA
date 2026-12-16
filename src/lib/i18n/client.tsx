"use client";

import { createContext, useContext, useMemo } from "react";
import type { Locale } from "@/lib/types";
import { makeTr, type TextDictionary, type Tr } from "./text";
import { DEFAULT_LOCALE, makeTranslator, messagesFor, type Translator } from "./index";

const I18nContext = createContext<{ locale: Locale; t: Translator }>({ locale: DEFAULT_LOCALE, t: makeTranslator(messagesFor(DEFAULT_LOCALE)) });

/** Makes the request's language available to client components (set once in the root layout). */
export const TrContext = createContext<Tr>(makeTr(null));

export function I18nProvider({ locale, texts, children }: { locale: Locale; texts: TextDictionary | null; children: React.ReactNode }) {
  const value = useMemo(() => ({ locale, t: makeTranslator(messagesFor(locale)) }), [locale]);
  const tr = useMemo(() => makeTr(texts), [texts]);
  return <I18nContext.Provider value={value}><TrContext.Provider value={tr}>{children}</TrContext.Provider></I18nContext.Provider>;
}

export function useI18n() {
  return useContext(I18nContext);
}

export function useT() {
  return useContext(I18nContext).t;
}
