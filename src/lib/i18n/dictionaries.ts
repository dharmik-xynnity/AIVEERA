import type { Locale } from "@/lib/types";
import type { TextDictionary } from "./text";

/** Loaded on the server only; the browser receives the dictionary of its own language. */
export async function textDictionary(locale: Locale): Promise<TextDictionary | null> {
  switch (locale) {
    case "es": return (await import("./text/es.json")).default as TextDictionary;
    case "fr": return (await import("./text/fr.json")).default as TextDictionary;
    case "hi": return (await import("./text/hi.json")).default as TextDictionary;
    case "gu": return (await import("./text/gu.json")).default as TextDictionary;
    default: return null;
  }
}
