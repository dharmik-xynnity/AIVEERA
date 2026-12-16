// @pdf-lib/fontkit is compiled with regenerator: its complex-script shapers (Devanagari, Arabic …) need the runtime
import "regenerator-runtime/runtime";
import fs from "node:fs";
import path from "node:path";
import fontkit from "@pdf-lib/fontkit";
import { PDFHexString, PDFString, StandardFonts, type PDFDocument, type PDFFont, type PDFRef } from "pdf-lib";
import type { FontKey } from "@/lib/types";
import { FONTS, type HanScript } from "./fonts";

/**
 * Multilingual font resolution for PDF output.
 *
 * Every @fontsource package ships its glyphs split into subsets (latin, latin-ext, cyrillic, devanagari, and ~100
 * numbered subsets for Chinese) with a unicode.json map. For each character we use the certificate's chosen font when
 * one of its subsets covers it, otherwise the first Noto fallback that does (Hindi, Bengali, Tamil, Telugu, Gujarati,
 * Arabic, Hebrew, Thai, Cyrillic, Greek, Vietnamese, Chinese, Japanese, Korean), so every script prints instead of "?".
 * Text is then drawn as runs of consecutive characters sharing a font file; fontkit (used by pdf-lib) shapes each run,
 * which handles Devanagari conjuncts and Arabic joining.
 */

/** Fallback packages, in priority order. */
export const SCRIPT_FALLBACKS = [
  "noto-sans", // latin-ext, cyrillic, greek, vietnamese, devanagari
  "noto-sans-devanagari",
  "noto-sans-bengali",
  "noto-sans-tamil",
  "noto-sans-telugu",
  "noto-sans-gujarati",
  "noto-sans-arabic",
  "noto-sans-hebrew",
  "noto-sans-thai",
  "noto-sans-sc",
  "noto-sans-jp",
  "noto-sans-kr",
] as const;

function fallbackOrder(han: HanScript): string[] {
  if (han === "sc") return [...SCRIPT_FALLBACKS];
  const first = `noto-sans-${han}`;
  return SCRIPT_FALLBACKS.flatMap((p): string[] => (p === "noto-sans-sc" ? [first, p] : p === first ? [] : [p]));
}

const RTL = /[֐-ࣿיִ-﷿ﹰ-﻿]/;
/** combining marks and joiners stay with the preceding character (needed for correct shaping) */
const ATTACH = /[\p{M}‌‍]/u;
const NEUTRAL = /[\s\p{P}\p{Zs}0-9]/u;

interface Subset { name: string; ranges: [number, number][] }
const subsetCache = new Map<string, Subset[] | null>();

function fontsourceDir(pkg: string) {
  return path.join(process.cwd(), "node_modules", "@fontsource", pkg);
}

function subsets(pkg: string): Subset[] | null {
  if (subsetCache.has(pkg)) return subsetCache.get(pkg)!;
  let result: Subset[] | null = null;
  try {
    const map = JSON.parse(fs.readFileSync(path.join(fontsourceDir(pkg), "unicode.json"), "utf8")) as Record<string, string>;
    result = Object.entries(map).map(([key, value]) => ({
      name: key.replace(/^\[|\]$/g, ""),
      ranges: value.split(",").map((part) => {
        const [a, b] = part.trim().replace(/^U\+/i, "").split("-");
        const start = parseInt(a, 16);
        return [start, b ? parseInt(b, 16) : start] as [number, number];
      }).filter(([a]) => Number.isFinite(a)),
    }));
  } catch {
    result = null;
  }
  subsetCache.set(pkg, result);
  return result;
}

const fileCache = new Map<string, Buffer | null>();
function subsetFile(pkg: string, subset: string, weight: number, style: "normal" | "italic"): string | null {
  const candidates: [number, "normal" | "italic"][] = [[weight, style], [weight, "normal"], [400, style], [400, "normal"]];
  for (const [w, s] of candidates) {
    const file = path.join(fontsourceDir(pkg), "files", `${pkg}-${subset}-${w}-${s}.woff`);
    if (fileCache.get(file) !== null && (fileCache.has(file) || fs.existsSync(file))) return file;
    fileCache.set(file, null);
  }
  return null;
}

function readFile(file: string) {
  let b = fileCache.get(file);
  if (!b) {
    b = fs.readFileSync(file);
    fileCache.set(file, b);
  }
  return b;
}

const fileRanges = new Map<string, [number, number][]>();

/** The font file (package subset) that covers a code point, or null. */
function coveringFile(pkg: string, cp: number, weight: number, style: "normal" | "italic"): string | null {
  const list = subsets(pkg);
  if (!list) return null;
  for (const s of list) {
    if (s.ranges.some(([a, b]) => cp >= a && cp <= b)) {
      const file = subsetFile(pkg, s.name, weight, style);
      if (file) {
        fileRanges.set(file, s.ranges);
        return file;
      }
    }
  }
  return null;
}

function fileCovers(file: string, cp: number) {
  if (cp === 0x20) return true; // every subset keeps the space glyph
  return fileRanges.get(file)?.some(([a, b]) => cp >= a && cp <= b) ?? false;
}

/** Parsed font (for shaping complex scripts into outlines), cached per file. */
const shaperCache = new Map<string, FontkitFont>();
type FontkitFont = ReturnType<typeof fontkit.create>;
function shaperFont(file: string) {
  let f = shaperCache.get(file);
  if (!f) {
    f = fontkit.create(readFile(file));
    shaperCache.set(file, f);
  }
  return f;
}

/** WinAnsi characters the 14 standard PDF fonts can draw. */
const WIN_ANSI = /^[\x20-\x7E -ÿ–—‘’“”•…€]$/;

const STANDARD: Record<"serif" | "sans" | "mono", [StandardFonts, StandardFonts, StandardFonts, StandardFonts]> = {
  serif: [StandardFonts.TimesRoman, StandardFonts.TimesRomanBold, StandardFonts.TimesRomanItalic, StandardFonts.TimesRomanBoldItalic],
  sans: [StandardFonts.Helvetica, StandardFonts.HelveticaBold, StandardFonts.HelveticaOblique, StandardFonts.HelveticaBoldOblique],
  mono: [StandardFonts.Courier, StandardFonts.CourierBold, StandardFonts.CourierOblique, StandardFonts.CourierBoldOblique],
};

export interface TextRun {
  text: string;
  font: PDFFont;
  /** complex scripts are drawn as shaped vector outlines (pdf-lib ignores the shaper's glyph positioning) */
  outline?: FontkitFont;
}

/**
 * Shapes a run with fontkit (joining, conjuncts, mark positioning, right-to-left order) and returns an SVG path with
 * the baseline at y = 0 (SVG y axis points down) plus the advance width, at the given font size.
 */
export function outlineFor(run: TextRun, size: number): { path: string; width: number } | null {
  if (!run.outline) return null;
  const font = run.outline;
  const layout = font.layout(run.text);
  const scale = size / font.unitsPerEm;
  const parts: string[] = [];
  let pen = 0;
  layout.glyphs.forEach((g, i) => {
    // fontkit's Path type omits the commands list it exposes at runtime
    const glyph = g as unknown as { path: { commands: { command: string; args: number[] }[] } };
    const pos = layout.positions[i] as { xAdvance: number; xOffset: number; yOffset: number };
    const ox = pen + pos.xOffset * scale;
    const oy = pos.yOffset * scale;
    const pt = (a: number[], j: number) => `${(ox + a[j] * scale).toFixed(2)} ${(-(oy + a[j + 1] * scale)).toFixed(2)}`;
    for (const c of glyph.path.commands) {
      if (c.command === "moveTo") parts.push(`M${pt(c.args, 0)}`);
      else if (c.command === "lineTo") parts.push(`L${pt(c.args, 0)}`);
      else if (c.command === "quadraticCurveTo") parts.push(`Q${pt(c.args, 0)} ${pt(c.args, 2)}`);
      else if (c.command === "bezierCurveTo") parts.push(`C${pt(c.args, 0)} ${pt(c.args, 2)} ${pt(c.args, 4)}`);
      else if (c.command === "closePath") parts.push("Z");
    }
    pen += pos.xAdvance * scale;
  });
  return { path: parts.join(" "), width: pen };
}

/** Character codes of the invisible text layer. Right-to-left runs are stored in display order, as PDF readers expect. */
export function invisibleText(text: string): { codes: PDFHexString; units: number } {
  const shown = RTL.test(text) ? Array.from(text).reverse().join("") : text;
  let hex = "";
  for (let i = 0; i < shown.length; i++) hex += shown.charCodeAt(i).toString(16).padStart(4, "0").toUpperCase();
  return { codes: PDFHexString.of(hex), units: shown.length };
}

/** Width of every character in the invisible text font, in em. */
export const INVISIBLE_ADVANCE = 0.5;

/** Resolves and embeds fonts for one PDF document. */
export class MultiScriptFonts {
  private embedded = new Map<string, Promise<PDFFont>>();
  /** East Asian font to try first (set per certificate) */
  han: HanScript = "sc";
  private textLayer: Promise<PDFRef> | null = null;
  constructor(private doc: PDFDocument) {}

  private embedFile(file: string) {
    let f = this.embedded.get(file);
    if (!f) {
      f = this.doc.embedFont(readFile(file), { subset: true });
      this.embedded.set(file, f);
    }
    return f;
  }

  private embedStandard(family: FontKey, bold: boolean, italic: boolean) {
    const def = FONTS[family];
    const kind = (family in STANDARD ? family : def?.category === "Sans" ? "sans" : "serif") as "serif" | "sans" | "mono";
    const key = `std:${kind}:${bold}:${italic}`;
    let f = this.embedded.get(key);
    if (!f) {
      f = this.doc.embedFont(STANDARD[kind][bold && italic ? 3 : italic ? 2 : bold ? 1 : 0]);
      this.embedded.set(key, f);
    }
    return f;
  }

  /** Splits text into runs that each use one font able to draw them. Characters no font covers become "?". */
  async runs(text: string, family: FontKey, bold: boolean, italic: boolean): Promise<{ runs: TextRun[]; rtl: boolean }> {
    const def = FONTS[family];
    const weight = bold ? 700 : 400;
    const style = italic ? "italic" : "normal";
    const primaryWeight = bold && def?.variants?.bold ? 700 : 400;
    const primaryStyle = italic && def?.variants?.italic ? "italic" : "normal";
    type Piece = { text: string; source: string };
    const pieces: Piece[] = [];
    for (const ch of Array.from(text.normalize("NFC"))) {
      const cp = ch.codePointAt(0)!;
      const last = pieces[pieces.length - 1];
      if (last && (ATTACH.test(ch) || (NEUTRAL.test(ch) && last.source !== "std" && last.source !== "?" && fileCovers(last.source, cp)))) {
        // keep marks, and spaces/punctuation the run's font covers, with the preceding run (needed for shaping)
        last.text += ch;
        continue;
      }
      let source: string | null = null;
      if (def?.pkg) source = coveringFile(def.pkg, cp, primaryWeight, primaryStyle);
      if (!source && WIN_ANSI.test(ch)) source = def?.pkg ? coveringFile(def.pkg, cp, 400, "normal") ?? "std" : "std";
      if (!source) for (const pkg of fallbackOrder(this.han)) { source = coveringFile(pkg, cp, weight, style); if (source) break; }
      const piece = source ?? "?";
      const add = piece === "?" ? "?" : ch;
      if (last && last.source === piece) last.text += add;
      else pieces.push({ text: add, source: piece });
    }
    const runs: TextRun[] = [];
    for (const p of pieces) {
      let font: PDFFont;
      try {
        font = p.source === "std" || p.source === "?" ? await this.embedStandard(family, bold, italic) : await this.embedFile(p.source);
      } catch {
        font = await this.embedStandard(family, bold, italic);
      }
      const shaped = p.source !== "std" && p.source !== "?" && needsShaping(p.text);
      runs.push({ text: p.text, font, ...(shaped ? { outline: shaperFont(p.source) } : {}) });
    }
    // paragraph direction follows the first strong (letter) character, as in the Unicode bidi algorithm
    const firstStrong = Array.from(text).find((c) => /\p{L}/u.test(c)) ?? "";
    return { runs, rtl: RTL.test(firstStrong) };
  }

  /**
   * The font of the invisible text layer that sits on outlined scripts: UTF-16 code units are the character codes and
   * each maps to itself, so any script can be selected, searched and copied. Only an empty glyph is embedded.
   */
  invisibleTextFont(): Promise<PDFRef> {
    return (this.textLayer ??= this.embedInvisibleFont());
  }

  private async embedInvisibleFont(): Promise<PDFRef> {
    const ctx = this.doc.context;
    const base = shaperFont(path.join(fontsourceDir("noto-sans"), "files", "noto-sans-latin-400-normal.woff"));
    // a subset without glyphs keeps only .notdef
    const bytes = await new Promise<Buffer>((resolve, reject) => {
      const parts: Uint8Array[] = [];
      const stream = (base.createSubset() as unknown as { encodeStream(): NodeJS.ReadableStream }).encodeStream();
      stream.on("data", (b: Uint8Array) => parts.push(b)).on("end", () => resolve(Buffer.concat(parts))).on("error", reject);
    });
    const name = "AIVEERAText";
    const descriptor = ctx.register(ctx.obj({
      Type: "FontDescriptor", FontName: name, Flags: 5, FontBBox: [0, -200, 500, 1000], ItalicAngle: 0,
      Ascent: 1000, Descent: -200, CapHeight: 1000, StemV: 80, FontFile2: ctx.register(ctx.flateStream(bytes, { Length1: bytes.length })),
    }));
    const cid = ctx.register(ctx.obj({
      Type: "Font", Subtype: "CIDFontType2", BaseFont: name, DW: INVISIBLE_ADVANCE * 1000, FontDescriptor: descriptor,
      CIDSystemInfo: { Registry: PDFString.of("Adobe"), Ordering: PDFString.of("Identity"), Supplement: 0 },
      CIDToGIDMap: ctx.register(ctx.flateStream(new Uint8Array(131072))),
    }));
    const cmap = ctx.register(ctx.flateStream([
      "/CIDInit /ProcSet findresource begin", "12 dict begin", "begincmap",
      "/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def", "/CMapName /Adobe-Identity-UCS def", "/CMapType 2 def",
      "1 begincodespacerange", "<0000> <FFFF>", "endcodespacerange", "1 beginbfrange", "<0000> <FFFF> <0000>", "endbfrange",
      "endcmap", "CMapName currentdict /CMap defineresource pop", "end", "end",
    ].join("\n")));
    return ctx.register(ctx.obj({ Type: "Font", Subtype: "Type0", BaseFont: name, Encoding: "Identity-H", DescendantFonts: [cid], ToUnicode: cmap }));
  }

  /** A single font for simple cases (e.g. the verification footer). */
  primary(family: FontKey, bold: boolean, italic: boolean) {
    return this.embedStandard(family, bold, italic);
  }
}

/** True when text needs complex shaping, so it should not be laid out glyph-by-glyph (e.g. on a curve). */
export function needsShaping(text: string) {
  return /[֐-ࣿऀ-෿฀-๿יִ-﷿ﹰ-﻿]/.test(text);
}
