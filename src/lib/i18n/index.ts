import type { ReactNode } from "react";
import type { Locale } from "@/lib/types";
import { en, type MessageKey } from "./messages/en";
import { es } from "./messages/es";
import { fr } from "./messages/fr";
import { gu } from "./messages/gu";
import { hi } from "./messages/hi";

/**
 * Interface languages. These dictionaries cover the console chrome, sign-in / registration and the public verification
 * pages; text.ts covers every other screen. Add a language here, in dictionaries.ts, in emails.ts and to Locale.
 */
export const LOCALES: { code: Locale; label: string; english: string; glyph: string }[] = [
  { code: "en", label: "English", english: "English", glyph: "A" },
  { code: "gu", label: "ગુજરાતી", english: "Gujarati", glyph: "અ" },
  { code: "hi", label: "हिन्दी", english: "Hindi", glyph: "अ" },
  { code: "es", label: "Español", english: "Spanish", glyph: "Ñ" },
  { code: "fr", label: "Français", english: "French", glyph: "Ç" },
];
export const DEFAULT_LOCALE: Locale = "en";
export const LOCALE_COOKIE = "aiveera_locale";

const DICTIONARIES: Record<Locale, Record<MessageKey, string>> = { en, es, fr, hi, gu };

export type { MessageKey };
export type Vars = Record<string, string | number>;
export type Translator = (key: MessageKey, vars?: Vars) => string;

export function isLocale(value: unknown): value is Locale {
  return typeof value === "string" && value in DICTIONARIES;
}

export function messagesFor(locale: Locale) {
  return DICTIONARIES[locale] ?? en;
}

export function makeTranslator(messages: Record<MessageKey, string>): Translator {
  return (key, vars) => {
    const text = messages[key] ?? en[key] ?? key;
    return vars ? text.replace(/\{(\w+)\}/g, (m, name: string) => (name in vars ? String(vars[name]) : m)) : text;
  };
}

/** Like the translator, but placeholders may be React nodes (links, bold text…). */
export function richText(text: string, parts: Record<string, ReactNode>): ReactNode[] {
  return text.split(/(\{\w+\})/).map((piece) => {
    const m = /^\{(\w+)\}$/.exec(piece);
    return m && m[1] in parts ? parts[m[1]] : piece;
  });
}

/** Picks the best supported language from an Accept-Language header. */
export function localeFromHeader(header: string | null | undefined): Locale | null {
  if (!header) return null;
  const ranked = header
    .split(",")
    .map((part) => {
      const [tag, q] = part.trim().split(";q=");
      return { tag: tag.toLowerCase().split("-")[0], q: q ? Number(q) : 1 };
    })
    .sort((a, b) => b.q - a.q);
  return ranked.find((r) => isLocale(r.tag))?.tag as Locale | undefined ?? null;
}
