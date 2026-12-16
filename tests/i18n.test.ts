import { describe, expect, it } from "vitest";
import { LOCALES, localeFromHeader, makeTranslator, messagesFor } from "@/lib/i18n";
import { en } from "@/lib/i18n/messages/en";
import { textDictionary } from "@/lib/i18n/dictionaries";
import { EMAIL_TEXTS, localizedEmail } from "@/lib/i18n/emails";
import { makeTr } from "@/lib/i18n/text";
import { DEFAULT_EMAIL_TEMPLATES } from "@/lib/defaults";

describe("interface languages", () => {
  it("every dictionary translates every key, keeping the placeholders", () => {
    for (const { code } of LOCALES) {
      const messages = messagesFor(code);
      for (const [key, source] of Object.entries(en)) {
        const text = messages[key as keyof typeof en];
        expect(text, `${code}: ${key}`).toBeTruthy();
        const placeholders = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort();
        expect(placeholders(text), `${code}: ${key}`).toEqual(placeholders(source));
      }
    }
  });

  it("fills placeholders", () => {
    const t = makeTranslator(messagesFor("fr"));
    expect(t("verify.revokedOn", { date: "3 mars 2026" })).toBe("Révoqué le 3 mars 2026.");
  });

  it("every screen text is translated in every language, with placeholders of its own only", async () => {
    const dictionaries = await Promise.all((["es", "fr", "hi", "gu"] as const).map((code) => textDictionary(code)));
    const keys = Object.keys(dictionaries[0]!).sort();
    const placeholders = (s: string) => s.match(/\{\d+\}|\{\{\w+\}\}/g) ?? [];
    for (const dict of dictionaries) {
      expect(Object.keys(dict!).sort()).toEqual(keys);
      for (const [source, text] of Object.entries(dict!)) {
        expect(text.trim(), source).not.toBe("");
        for (const p of placeholders(text)) expect(placeholders(source), source).toContain(p);
      }
    }
  });

  it("translates finished server messages and keeps unknown text", async () => {
    const tr = makeTr(await textDictionary("es"));
    expect(tr("Showing {0} of {1}", 10, 25)).toBe("Mostrando 10 de 25");
    expect(tr.message("Page 1 of 4")).toBe("Página 1 de 4");
    expect(tr.message("This PDF was signed with a certificate that AIVEERA does not use for CERT-2026-ABCD1234, so it may have been edited and re-signed. Do not rely on this copy; open the full verification or ask the issuer for a new copy."))
      .toMatch(/^Este PDF se firmó con un certificado que AIVEERA no usa para CERT-2026-ABCD1234/);
    expect(tr.message("This PDF was changed after it was signed: its digital signature no longer matches. Do not rely on this copy of CERT-2026-ABCD1234; open the full verification or ask the issuer for a new copy."))
      .toBe("Este PDF se modificó después de firmarse: su firma digital ya no coincide. No confíe en esta copia de CERT-2026-ABCD1234; abra la verificación completa o pida al emisor una copia nueva.");
    expect(tr.message("Translated 3 texts into Hindi. Dynamic fields such as {{recipient}} were kept as they are. Check long lines still fit.")).toContain("3 textos");
    expect(tr.message("5m ago")).toBe("hace 5 min");
    expect(tr.message("Password needs at least 10 characters, a symbol.")).toBe("La contraseña necesita al menos 10 caracteres, un símbolo.");
    expect(tr(" · 1 new person")).toBe(" · 1 persona nueva");
    expect(tr.message("Something nobody translated")).toBe("Something nobody translated");
  });

  it("sends account emails in the reader's language unless the template was edited", () => {
    for (const [key, texts] of Object.entries(EMAIL_TEXTS)) {
      const original = DEFAULT_EMAIL_TEMPLATES.find((t) => t.key === key);
      for (const text of Object.values(texts)) {
        if (original) for (const v of text.body.match(/\{\{\w+\}\}/g) ?? []) expect(original.body + original.subject, key).toContain(v);
      }
    }
    const reset = { ...DEFAULT_EMAIL_TEMPLATES.find((t) => t.key === "password_reset")!, updatedAt: "" };
    expect(localizedEmail(reset, "gu")?.subject).toContain("રીસેટ");
    expect(localizedEmail(reset, "en")).toBeNull();
    expect(localizedEmail({ ...reset, subject: "Our own subject" }, "gu")).toBeNull();
  });

  it("picks the best supported browser language", () => {
    expect(localeFromHeader("de-DE,de;q=0.9,fr;q=0.8,en;q=0.5")).toBe("fr");
    expect(localeFromHeader("hi-IN")).toBe("hi");
    expect(localeFromHeader("de")).toBeNull();
    expect(localeFromHeader(undefined)).toBeNull();
  });
});
