import type { FontKey } from "@/lib/types";

/**
 * Font registry shared by the editor (CSS), the SVG renderer and the PDF renderer.
 * Standard fonts use the 14 built-in PDF fonts; the others are embedded from @fontsource WOFF files.
 */
export interface FontDef {
  label: string;
  css: string;
  category: "Serif" | "Sans" | "Display" | "Script" | "Mono" | "Gujarati";
  /** average glyph width / font size for regular & bold (calibrated against the real font metrics) */
  factor: [number, number];
  pkg?: string;
  variants?: { bold?: boolean; italic?: boolean };
}

const BASE_FONTS: Record<FontKey, FontDef> = {
  serif: { label: "Times", css: "'Times New Roman', Times, serif", category: "Serif", factor: [0.419, 0.444] },
  sans: { label: "Helvetica", css: "Helvetica, Arial, sans-serif", category: "Sans", factor: [0.455, 0.489] },
  mono: { label: "Courier", css: "'Courier New', Courier, monospace", category: "Mono", factor: [0.6, 0.6] },
  playfair: { label: "Playfair Display", css: "'Playfair Display', serif", category: "Serif", factor: [0.463, 0.475], pkg: "playfair-display", variants: { bold: true, italic: true } },
  lora: { label: "Lora", css: "'Lora', serif", category: "Serif", factor: [0.481, 0.492], pkg: "lora", variants: { bold: true, italic: true } },
  cinzel: { label: "Cinzel", css: "'Cinzel', serif", category: "Display", factor: [0.568, 0.579], pkg: "cinzel", variants: { bold: true } },
  montserrat: { label: "Montserrat", css: "'Montserrat', sans-serif", category: "Sans", factor: [0.517, 0.543], pkg: "montserrat", variants: { bold: true, italic: true } },
  poppins: { label: "Poppins", css: "'Poppins', sans-serif", category: "Sans", factor: [0.513, 0.525], pkg: "poppins", variants: { bold: true, italic: true } },
  greatvibes: { label: "Great Vibes", css: "'Great Vibes', cursive", category: "Script", factor: [0.313, 0.313], pkg: "great-vibes", variants: {} },
  dancing: { label: "Dancing Script", css: "'Dancing Script', cursive", category: "Script", factor: [0.373, 0.384], pkg: "dancing-script", variants: { bold: true } },
  cormorant: { label: "Cormorant Garamond", css: "'Cormorant Garamond', serif", category: "Serif", factor: [0.406, 0.411], pkg: "cormorant-garamond", variants: { bold: true, italic: true } },
  garamond: { label: "EB Garamond", css: "'EB Garamond', serif", category: "Serif", factor: [0.399, 0.436], pkg: "eb-garamond", variants: { bold: true, italic: true } },
  merriweather: { label: "Merriweather", css: "'Merriweather', serif", category: "Serif", factor: [0.497, 0.509], pkg: "merriweather", variants: { bold: true, italic: true } },
  baskerville: { label: "Libre Baskerville", css: "'Libre Baskerville', serif", category: "Serif", factor: [0.535, 0.549], pkg: "libre-baskerville", variants: { bold: true, italic: true } },
  raleway: { label: "Raleway", css: "'Raleway', sans-serif", category: "Sans", factor: [0.476, 0.492], pkg: "raleway", variants: { bold: true, italic: true } },
  oswald: { label: "Oswald", css: "'Oswald', sans-serif", category: "Display", factor: [0.375, 0.422], pkg: "oswald", variants: { bold: true } },
  pinyon: { label: "Pinyon Script", css: "'Pinyon Script', cursive", category: "Script", factor: [0.375, 0.375], pkg: "pinyon-script", variants: {} },
  alexbrush: { label: "Alex Brush", css: "'Alex Brush', cursive", category: "Script", factor: [0.353, 0.353], pkg: "alex-brush", variants: {} },
  hindvadodara: { label: "Hind Vadodara · ગુજરાતી", css: "'Hind Vadodara', sans-serif", category: "Gujarati", factor: [0.44, 0.463], pkg: "hind-vadodara", variants: { bold: true } },
  muktavaani: { label: "Mukta Vaani · ગુજરાતી", css: "'Mukta Vaani', sans-serif", category: "Gujarati", factor: [0.426, 0.448], pkg: "mukta-vaani", variants: { bold: true } },
  notoserifgujarati: { label: "Noto Serif · ગુજરાતી", css: "'Noto Serif Gujarati', serif", category: "Gujarati", factor: [0.491, 0.522], pkg: "noto-serif-gujarati", variants: { bold: true } },
  rasa: { label: "Rasa · ગુજરાતી", css: "'Rasa', serif", category: "Gujarati", factor: [0.401, 0.41], pkg: "rasa", variants: { bold: true, italic: true } },
  baloobhai: { label: "Baloo Bhai · ગુજરાતી", css: "'Baloo Bhai 2', sans-serif", category: "Gujarati", factor: [0.439, 0.46], pkg: "baloo-bhai-2", variants: { bold: true } },
  shrikhand: { label: "Shrikhand · ગુજરાતી", css: "'Shrikhand', serif", category: "Gujarati", factor: [0.538, 0.538], pkg: "shrikhand", variants: {} },
  parisienne: { label: "Parisienne", css: "'Parisienne', cursive", category: "Script", factor: [0.394, 0.394], pkg: "parisienne", variants: {} },
};

/**
 * Noto families for scripts the certificate fonts don't cover (loaded in the root layout with unicode-range, so the
 * browser only downloads a subset when a page contains those characters). The PDF renderer uses the same fallbacks.
 */
export const SCRIPT_FALLBACK_CSS =
  "'Noto Sans', 'Noto Sans Devanagari', 'Noto Sans Bengali', 'Noto Sans Tamil', 'Noto Sans Telugu', 'Noto Sans Gujarati', " +
  "'Noto Sans Arabic', 'Noto Sans Hebrew', 'Noto Sans Thai', 'Noto Sans SC', 'Noto Sans JP', 'Noto Sans KR'";

function withScriptFallbacks(css: string) {
  const i = css.lastIndexOf(",");
  return i < 0 ? `${css}, ${SCRIPT_FALLBACK_CSS}` : `${css.slice(0, i)}, ${SCRIPT_FALLBACK_CSS}${css.slice(i)}`;
}

export const FONTS = Object.fromEntries(
  Object.entries(BASE_FONTS).map(([key, def]) => [key, { ...def, css: withScriptFallbacks(def.css) }]),
) as Record<FontKey, FontDef>;

export type HanScript = "sc" | "jp" | "kr";

/** Which East Asian font a text needs first: the same ideographs are drawn differently in Japanese, Korean and Chinese. */
export function hanScript(text: string): HanScript {
  if (/[ぁ-ヿｦ-ﾟ]/.test(text)) return "jp";
  if (/[ᄀ-ᇿ㄰-㆏가-힯]/.test(text)) return "kr";
  return "sc";
}

/** A font stack with the Japanese or Korean fallback ahead of the Chinese one when the text calls for it. */
export function preferHan(css: string, han: HanScript) {
  if (han === "sc") return css;
  const name = han === "jp" ? "'Noto Sans JP'" : "'Noto Sans KR'";
  return css.replace(`, ${name}`, "").replace("'Noto Sans SC'", `${name}, 'Noto Sans SC'`);
}

export const FONT_KEYS = Object.keys(FONTS) as FontKey[];
