import type { CanvasDesign, CanvasElement, FontKey, PatternKind, TemplateDesign } from "@/lib/types";
import { formatDate, initials } from "@/lib/utils";
import { FONTS } from "./fonts";

/**
 * Isomorphic certificate layout engine.
 * Produces vector primitives in PDF point space (A4 landscape = 842×595). The same primitives are rendered
 * to SVG (browser) and to PDF (pdf-lib), so the downloaded PDF matches the on-screen certificate.
 * Two design modes are supported: preset "layouts" (legacy) and free-form "canvas" (Canva-style editor).
 */

export const PAGE_W = 842;
export const PAGE_H = 595;

export type FontWeight = "regular" | "bold" | "italic";

/** A drop shadow behind text: offset (dx, dy), blur radius, colour and opacity. */
export interface TextShadow { dx: number; dy: number; blur: number; color: string; opacity: number }

export type LayoutElement =
  | { k: "rect"; x: number; y: number; w: number; h: number; fill?: string | null; stroke?: string | null; sw?: number; opacity?: number; rx?: number }
  | { k: "ellipse"; cx: number; cy: number; rx: number; ry: number; fill?: string | null; stroke?: string | null; sw?: number; opacity?: number }
  | { k: "line"; x1: number; y1: number; x2: number; y2: number; stroke: string; sw: number; opacity?: number }
  | { k: "circle"; cx: number; cy: number; r: number; fill?: string; stroke?: string; sw?: number }
  | {
      k: "text";
      x: number;
      y: number; // baseline, measured from top
      text: string;
      size: number;
      weight: FontWeight;
      color: string;
      anchor: "middle" | "start" | "end";
      spacing?: number;
      opacity?: number;
      family?: FontKey;
      bold?: boolean;
      italic?: boolean;
      shadow?: TextShadow;
    }
  | {
      /** text set along a circular arc; the middle of the text sits at the arc's apex */
      k: "arcText";
      cx: number;
      cy: number;
      r: number;
      /** true = arches upward (glyphs outside the circle); false = curves downward (glyphs inside) */
      up: boolean;
      text: string;
      size: number;
      weight: FontWeight;
      color: string;
      spacing?: number;
      opacity?: number;
      family?: FontKey;
      bold?: boolean;
      italic?: boolean;
      shadow?: TextShadow;
    }
  | { k: "image"; src: string; x: number; y: number; w: number; h: number; fit: "contain" | "cover"; opacity?: number }
  | { k: "qr"; x: number; y: number; size: number; value: string; fg: string; bg: string; opacity?: number }
  | { k: "group"; rotate: number; cx: number; cy: number; children: LayoutElement[] }
  | { k: "watermark"; text: string; color: string; w: number; h: number }
  | { k: "gradient"; x: number; y: number; w: number; h: number; type: "linear" | "radial"; stops: [number, string][]; angle: number }
  | { k: "pattern"; x: number; y: number; w: number; h: number; kind: PatternKind; color: string; size: number; opacity: number };

export interface RenderData {
  certificateNumber: string;
  recipientName: string;
  title: string;
  description: string;
  courseName: string | null;
  courseDuration: string | null;
  grade: string | null;
  credentialLevel: string | null;
  issuedAt: string;
  expiresAt: string | null;
  issuerName: string;
  issuerDesignation: string;
  organizationName: string;
  organizationLogo: string | null;
  verificationUrl: string;
  watermark?: string | null;
  /** Editor mode: show {{placeholders}} instead of values */
  rawPlaceholders?: boolean;
  /**
   * Signature slots (AV-77), by slot element id: the signatory and, once signed, the captured signature.
   * In the Studio the editor fills in the bound signatory without an image.
   */
  signatures?: Record<string, { name: string; designation: string; image: string | null }>;
  /** Studio: show a "Signature" hint in slots that have no captured signature */
  signatureHints?: boolean;
}

export function detailsLine(d: RenderData, showExpiry = true) {
  const parts: string[] = [`Issued ${formatDate(d.issuedAt, true)}`];
  if (showExpiry && d.expiresAt) parts.push(`Valid until ${formatDate(d.expiresAt, true)}`);
  if (d.grade) parts.push(`Grade: ${d.grade}`);
  if (d.courseDuration) parts.push(`Duration: ${d.courseDuration}`);
  if (d.credentialLevel) parts.push(`Level: ${d.credentialLevel}`);
  return parts.join("   •   ");
}

export function placeholderMap(d: RenderData): Record<string, string> {
  return {
    recipient: d.recipientName,
    name: d.recipientName,
    title: d.title,
    course: d.courseName || d.title,
    description: d.description,
    duration: d.courseDuration ?? "",
    grade: d.grade ?? "",
    level: d.credentialLevel ?? "",
    issuedate: formatDate(d.issuedAt, true),
    expirydate: d.expiresAt ? formatDate(d.expiresAt, true) : "",
    validuntil: d.expiresAt ? `Valid until ${formatDate(d.expiresAt, true)}` : "",
    details: detailsLine(d),
    organization: d.organizationName,
    initials: initials(d.organizationName) || "AV",
    issuername: d.issuerName,
    issuerdesignation: d.issuerDesignation,
    certificateid: d.certificateNumber,
    verifyurl: d.verificationUrl.replace(/\?.*$/, ""),
  };
}

export function fillPlaceholders(text: string, d: RenderData) {
  if (d.rawPlaceholders) return text;
  const map = placeholderMap(d);
  return text.replace(/\{\{\s*(\w+)\s*\}\}/g, (_, k: string) => {
    const v = map[k.toLowerCase()] ?? "";
    return k === k.toUpperCase() && k.length > 1 ? v.toUpperCase() : v;
  });
}

function charFactor(font: FontKey, bold: boolean) {
  const f = FONTS[font] ?? FONTS.serif;
  return f.factor[bold ? 1 : 0];
}

/** Chinese, Japanese and Korean characters are one em wide whatever the Latin font. */
const WIDE = /[ᄀ-ᇿ⺀-〿ぁ-㏿㐀-鿿가-힯豈-﫿＀-｠]/g;
/** Chinese and Japanese are written without spaces: a line may break after any character, but not before closing punctuation. */
const BREAKABLE = /[⺀-⿿ぁ-ヿ㐀-鿿豈-﫿][、。》」』】・ー！），：-？]*|[^⺀-⿿ぁ-ヿ㐀-鿿豈-﫿]+/g;

export function estimateWidth(text: string, size: number, font: FontKey, weight: FontWeight | "bold" | "regular" = "regular", spacing = 0) {
  const wide = text.match(WIDE)?.length ?? 0;
  return wide * size + (text.length - wide) * size * charFactor(font, weight === "bold") + Math.max(0, text.length - 1) * spacing;
}

export function wrapText(text: string, size: number, maxWidth: number, font: FontKey, weight: FontWeight = "regular", spacing = 0) {
  const words = text.split(/\s+/).filter(Boolean).flatMap((word) => (word.match(BREAKABLE) ?? [word]).map((w, i) => ({ w, joiner: i ? "" : " " })));
  const lines: string[] = [];
  let line = "";
  for (const { w, joiner } of words) {
    const candidate = line ? `${line}${joiner}${w}` : w;
    if (estimateWidth(candidate, size, font, weight, spacing) > maxWidth && line) {
      lines.push(line);
      line = w;
    } else line = candidate;
  }
  if (line) lines.push(line);
  return lines;
}

function fitSize(text: string, max: number, min: number, width: number, font: FontKey, weight: FontWeight, spacing = 0) {
  let size = max;
  while (size > min && estimateWidth(text, size, font, weight, spacing) > width) size -= 0.5;
  return size;
}

export function pageSize(design: TemplateDesign) {
  return design.canvas ? { w: design.canvas.width, h: design.canvas.height } : { w: PAGE_W, h: PAGE_H };
}

export function buildLayout(design: TemplateDesign, d: RenderData): LayoutElement[] {
  if (design.canvas) return buildCanvasLayout(design.canvas, d);
  return buildLegacyLayout(design, d);
}

// ---------------------------------------------------------------------------------------------
// Free-form canvas
// ---------------------------------------------------------------------------------------------

/** Maximum arc (degrees) that a fully bent (±100) text spans. */
const MAX_BEND_DEG = 330;

/** Circle geometry for bent text of a given (estimated) width. */
export function arcGeometry(curve: number, width: number, size: number) {
  const phi = (Math.min(100, Math.abs(curve)) / 100) * ((MAX_BEND_DEG * Math.PI) / 180);
  const r = Math.max(size, width / phi);
  const sag = r * (1 - Math.cos(Math.min(phi, 2 * Math.PI - 0.01) / 2));
  return { r, sag, height: size * 1.15 + sag };
}

export function textShadowOf(el: CanvasElement): TextShadow | undefined {
  if (!el.shadowColor) return undefined;
  const a = ((el.shadowAngle ?? 45) * Math.PI) / 180;
  const dist = el.shadowDistance ?? 4;
  return { dx: Math.cos(a) * dist, dy: Math.sin(a) * dist, blur: el.shadowBlur ?? 4, color: el.shadowColor, opacity: el.shadowOpacity ?? 0.45 };
}

/** Lays out a text element: returns its lines and effective font size. Shared by the editor for auto-height. */
export function layoutText(el: CanvasElement, d: RenderData) {
  if (el.curve && Math.abs(el.curve) >= 1) {
    // bent text is a single line along an arc
    const font = el.font ?? "sans";
    const weight = el.bold ? "bold" : "regular";
    const spacing = el.letterSpacing ?? 0;
    let text = fillPlaceholders(el.text ?? "", d).replace(/\s*\n\s*/g, " ").trim();
    if (el.uppercase) text = text.toUpperCase();
    const size = el.fontSize ?? 16;
    const width = estimateWidth(text, size, font, weight, spacing);
    const arc = arcGeometry(el.curve, width, size);
    return { lines: [text], size, lineBox: size, height: arc.height, arc };
  }
  const font = el.font ?? "sans";
  const bold = Boolean(el.bold);
  const spacing = el.letterSpacing ?? 0;
  let text = fillPlaceholders(el.text ?? "", d);
  if (el.uppercase) text = text.toUpperCase();
  let size = el.fontSize ?? 16;
  const paragraphs = text.split("\n");
  if (el.autoFit) {
    const longest = paragraphs.reduce((a, b) => (b.length > a.length ? b : a), "");
    size = fitSize(longest, size, 6, el.w, font, bold ? "bold" : "regular", spacing);
  }
  const lines = paragraphs.flatMap((p) => (p.trim() === "" ? [""] : el.autoFit ? [p] : wrapText(p, size, el.w, font, bold ? "bold" : "regular", spacing)));
  const lh = el.lineHeight ?? 1.25;
  return { lines, size, lineBox: size * lh, height: Math.max(1, lines.length) * size * lh, arc: null };
}

function elementPrimitives(el: CanvasElement, d: RenderData): LayoutElement[] {
  const op = el.opacity ?? 1;
  switch (el.type) {
    case "rect":
      return [{ k: "rect", x: el.x, y: el.y, w: el.w, h: el.h, fill: el.fill ?? null, stroke: el.stroke ?? null, sw: el.strokeWidth ?? 0, rx: el.radius ?? 0, opacity: op }];
    case "ellipse":
      return [{ k: "ellipse", cx: el.x + el.w / 2, cy: el.y + el.h / 2, rx: el.w / 2, ry: el.h / 2, fill: el.fill ?? null, stroke: el.stroke ?? null, sw: el.strokeWidth ?? 0, opacity: op }];
    case "line": {
      const y = el.y + el.h / 2;
      return [{ k: "line", x1: el.x, y1: y, x2: el.x + el.w, y2: y, stroke: el.stroke ?? "#0f172a", sw: el.strokeWidth ?? 2, opacity: op }];
    }
    case "image":
      return el.src ? [{ k: "image", src: el.src, x: el.x, y: el.y, w: el.w, h: el.h, fit: el.fit ?? "contain", opacity: op }] : [];
    case "logo":
      return d.organizationLogo ? [{ k: "image", src: d.organizationLogo, x: el.x, y: el.y, w: el.w, h: el.h, fit: "contain", opacity: op }] : [];
    case "qr": {
      const size = Math.min(el.w, el.h);
      return [{ k: "qr", x: el.x + (el.w - size) / 2, y: el.y + (el.h - size) / 2, size, value: d.verificationUrl, fg: el.fg ?? "#0f172a", bg: el.bg ?? "#ffffff", opacity: op }];
    }
    case "seal": {
      const r = Math.min(el.w, el.h) / 2;
      const cx = el.x + el.w / 2;
      const cy = el.y + el.h / 2;
      const ink = el.color ?? "#ffffff";
      const main = fillPlaceholders(el.text ?? "{{initials}}", d);
      const sub = fillPlaceholders(el.subtext ?? "CERTIFIED", d);
      const font = el.font ?? "serif";
      const mainSize = fitSize(main, r * 0.42, 6, r * 1.3, font, "bold");
      return [
        { k: "ellipse", cx, cy, rx: r, ry: r, fill: el.fill ?? "#b8860b", opacity: op },
        { k: "ellipse", cx, cy, rx: r * 0.85, ry: r * 0.85, stroke: ink, sw: Math.max(0.6, r * 0.03), opacity: op },
        { k: "ellipse", cx, cy, rx: r * 0.75, ry: r * 0.75, stroke: ink, sw: Math.max(0.3, r * 0.012), opacity: op },
        { k: "text", x: cx, y: cy + mainSize * 0.18, text: main, size: mainSize, weight: "bold", family: font, bold: true, color: ink, anchor: "middle", opacity: op },
        { k: "text", x: cx, y: cy + r * 0.42, text: sub, size: r * 0.16, weight: "bold", family: font, bold: true, color: ink, anchor: "middle", spacing: r * 0.03, opacity: op },
      ];
    }
    case "signature":
      return signaturePrimitives(el, d);
    case "text": {
      const { lines, size, lineBox, arc } = layoutText(el, d);
      const shadow = textShadowOf(el);
      const style = {
        weight: (el.bold ? "bold" : el.italic ? "italic" : "regular") as FontWeight, family: el.font ?? "sans", bold: Boolean(el.bold), italic: Boolean(el.italic),
        color: el.color ?? "#0f172a", spacing: el.letterSpacing || undefined, opacity: op, shadow,
      };
      if (arc) {
        if (!lines[0]) return [];
        const up = (el.curve ?? 0) > 0;
        const baseline = up ? el.y + size * 0.85 : el.y + arc.sag + size * 0.85;
        return [{ k: "arcText", cx: el.x + el.w / 2, cy: up ? baseline + arc.r : baseline - arc.r, r: arc.r, up, text: lines[0], size, ...style }];
      }
      const anchor = el.align === "left" ? "start" : el.align === "right" ? "end" : "middle";
      const x = el.align === "left" ? el.x : el.align === "right" ? el.x + el.w : el.x + el.w / 2;
      return lines
        .map((ln, i) => ({
          k: "text" as const, x, y: el.y + i * lineBox + (lineBox - size) / 2 + size * 0.8, text: ln, size,
          anchor: anchor as "start" | "middle" | "end", ...style,
        }))
        .filter((t) => t.text);
    }
  }
}

/**
 * A signature slot (AV-77): the captured signature above a line, then the signatory's name and designation.
 * Before it is signed only the line, name and designation show; the Studio shows a "Signature" hint instead of the image.
 */
export function signatureGeometry(el: Pick<CanvasElement, "y" | "h" | "fontSize">) {
  const nameSize = el.fontSize ?? 12;
  const roleSize = nameSize * 0.82;
  const lineY = el.y + el.h - nameSize * 1.35 - roleSize * 1.35 - 4;
  return { nameSize, roleSize, lineY, imageH: Math.max(0, lineY - el.y - 2) };
}

function signaturePrimitives(el: CanvasElement, d: RenderData): LayoutElement[] {
  const op = el.opacity ?? 1;
  const slot = d.signatures?.[el.id];
  const { nameSize, roleSize, lineY, imageH } = signatureGeometry(el);
  const ink = el.color ?? "#1f2937";
  const font = el.font ?? "lora";
  const cx = el.x + el.w / 2;
  const out: LayoutElement[] = [];
  if (slot?.image && imageH > 4) out.push({ k: "image", src: slot.image, x: el.x, y: el.y, w: el.w, h: imageH, fit: "contain", opacity: op });
  else if (d.rawPlaceholders || d.signatureHints || !d.signatures) {
    out.push({ k: "text", x: cx, y: lineY - 6, text: "Signature", size: Math.max(6, Math.min(imageH * 0.6, nameSize * 1.8)), weight: "regular", family: "greatvibes", color: "#94a3b8", anchor: "middle", opacity: op });
  }
  out.push({ k: "line", x1: el.x + el.w * 0.08, y1: lineY, x2: el.x + el.w * 0.92, y2: lineY, stroke: el.stroke ?? "#334155", sw: el.strokeWidth ?? 0.8, opacity: op });
  const name = slot?.name ?? (d.rawPlaceholders ? "Signatory" : "");
  const role = slot?.designation ?? (d.rawPlaceholders ? "Designation" : "");
  if (name) out.push({ k: "text", x: cx, y: lineY + 4 + nameSize, text: name, size: fitSize(name, nameSize, 6, el.w, font, "bold"), weight: "bold", family: font, bold: true, color: ink, anchor: "middle", opacity: op });
  if (role) out.push({ k: "text", x: cx, y: lineY + 4 + nameSize * 1.35 + roleSize, text: role, size: fitSize(role, roleSize, 5, el.w, font, "regular"), weight: "regular", family: font, color: el.fill ?? "#64748b", anchor: "middle", opacity: op });
  return out;
}

export function buildCanvasLayout(c: CanvasDesign, d: RenderData, opts: { excludeIds?: string[] } = {}): LayoutElement[] {
  const els: LayoutElement[] = [{ k: "rect", x: 0, y: 0, w: c.width, h: c.height, fill: c.background }];
  const g = c.backgroundGradient;
  if (g) {
    const stops: [number, string][] = g.via ? [[0, g.from], [0.5, g.via], [1, g.to]] : [[0, g.from], [1, g.to]];
    els.push({ k: "gradient", x: 0, y: 0, w: c.width, h: c.height, type: g.type, stops, angle: g.angle ?? 90 });
  }
  if (c.backgroundImage) els.push({ k: "image", src: c.backgroundImage, x: 0, y: 0, w: c.width, h: c.height, fit: c.backgroundFit ?? "cover", opacity: c.backgroundOpacity ?? 1 });
  const pt = c.backgroundPattern;
  if (pt && pt.opacity > 0) els.push({ k: "pattern", x: 0, y: 0, w: c.width, h: c.height, kind: pt.kind, color: pt.color, size: Math.max(4, pt.size), opacity: pt.opacity });
  for (const el of c.elements) {
    if (el.hidden || opts.excludeIds?.includes(el.id)) continue;
    const children = elementPrimitives(el, d);
    if (el.rotation) els.push({ k: "group", rotate: el.rotation, cx: el.x + el.w / 2, cy: el.y + el.h / 2, children });
    else els.push(...children);
  }
  if (d.watermark) els.push({ k: "watermark", text: d.watermark, color: d.watermark === "DRAFT" ? "#64748b" : "#dc2626", w: c.width, h: c.height });
  return els;
}

// ---------------------------------------------------------------------------------------------
// Legacy preset layouts
// ---------------------------------------------------------------------------------------------

function buildLegacyLayout(design: TemplateDesign, d: RenderData): LayoutElement[] {
  const W = PAGE_W;
  const H = PAGE_H;
  const font = design.fontFamily;
  const els: LayoutElement[] = [];
  const muted = design.textColor;

  els.push({ k: "rect", x: 0, y: 0, w: W, h: H, fill: design.backgroundColor });
  if (design.backgroundImage) {
    els.push({ k: "image", src: design.backgroundImage, x: 0, y: 0, w: W, h: H, fit: "cover", opacity: 0.25 });
  }

  const modern = design.layout === "modern";
  const minimal = design.layout === "minimal";
  const elegant = design.layout === "elegant";

  if (design.borderStyle === "single") {
    els.push({ k: "rect", x: 18, y: 18, w: W - 36, h: H - 36, stroke: design.borderColor, sw: 2 });
  } else if (design.borderStyle === "double" || design.borderStyle === "ornate") {
    els.push({ k: "rect", x: 14, y: 14, w: W - 28, h: H - 28, stroke: design.borderColor, sw: 3.5 });
    els.push({ k: "rect", x: 24, y: 24, w: W - 48, h: H - 48, stroke: design.borderColor, sw: 1 });
  }
  if (design.borderStyle === "ornate" || elegant) {
    const o = 32;
    const L = 46;
    const c = design.accentColor;
    const corners: [number, number, number, number][] = [
      [o, o, 1, 1],
      [W - o, o, -1, 1],
      [o, H - o, 1, -1],
      [W - o, H - o, -1, -1],
    ];
    for (const [x, y, dx, dy] of corners) {
      els.push({ k: "line", x1: x, y1: y, x2: x + L * dx, y2: y, stroke: c, sw: 2.5 });
      els.push({ k: "line", x1: x, y1: y, x2: x, y2: y + L * dy, stroke: c, sw: 2.5 });
      els.push({ k: "line", x1: x + 8 * dx, y1: y + 8 * dy, x2: x + (L - 14) * dx, y2: y + 8 * dy, stroke: c, sw: 1 });
      els.push({ k: "line", x1: x + 8 * dx, y1: y + 8 * dy, x2: x + 8 * dx, y2: y + (L - 14) * dy, stroke: c, sw: 1 });
      els.push({ k: "circle", cx: x, cy: y, r: 3.5, fill: c });
    }
  }

  let cx = W / 2;
  let cw = 580;

  if (modern) {
    els.push({ k: "rect", x: 0, y: 0, w: 210, h: H, fill: design.primaryColor });
    els.push({ k: "rect", x: 210, y: 0, w: 6, h: H, fill: design.accentColor });
    cx = 526;
    cw = 520;
    if (design.showLogo && d.organizationLogo) {
      els.push({ k: "rect", x: 40, y: 40, w: 130, h: 70, fill: "#ffffff" });
      els.push({ k: "image", src: d.organizationLogo, x: 48, y: 46, w: 114, h: 58, fit: "contain" });
    }
    if (design.showOrgName) {
      const lines = wrapText(d.organizationName.toUpperCase(), 10, 160, font, "bold").slice(0, 3);
      lines.forEach((ln, i) =>
        els.push({ k: "text", x: 105, y: 140 + i * 14, text: ln, size: 10, weight: "bold", color: "#ffffff", anchor: "middle", spacing: 1.5 }),
      );
    }
    if (design.showQr) {
      els.push({ k: "rect", x: 45, y: H - 190, w: 120, h: 120, fill: "#ffffff" });
      els.push({ k: "qr", x: 52, y: H - 183, size: 106, value: d.verificationUrl, fg: "#0f172a", bg: "#ffffff" });
      els.push({ k: "text", x: 105, y: H - 56, text: "SCAN TO VERIFY", size: 7.5, weight: "bold", color: "#ffffff", anchor: "middle", spacing: 1.5 });
    }
    if (design.showCertificateId) {
      els.push({ k: "text", x: 105, y: H - 40, text: d.certificateNumber, size: 8, weight: "regular", color: "#ffffff", anchor: "middle", opacity: 0.9 });
    }
  } else if (minimal) {
    els.push({ k: "rect", x: 0, y: 0, w: W, h: 8, fill: design.primaryColor });
    els.push({ k: "rect", x: 0, y: 8, w: W, h: 3, fill: design.accentColor });
    cw = 600;
  }

  let y = modern ? 82 : 64;
  if (!modern) {
    if (design.showLogo && d.organizationLogo) {
      els.push({ k: "image", src: d.organizationLogo, x: cx - 70, y: 40, w: 140, h: 52, fit: "contain" });
      y = 112;
    }
    if (design.showOrgName) {
      els.push({ k: "text", x: cx, y, text: d.organizationName.toUpperCase(), size: 11, weight: "bold", color: design.primaryColor, anchor: "middle", spacing: 2.5 });
      y += 36;
    } else y += 18;
  }

  const title = fillPlaceholders(design.titleText || d.title, d);
  const titleSize = fitSize(title, 34, 20, cw, font, "bold");
  els.push({ k: "text", x: cx, y: y + 6, text: title, size: titleSize, weight: "bold", color: design.primaryColor, anchor: "middle" });
  y += 22;
  els.push({ k: "line", x1: cx - 44, y1: y, x2: cx + 44, y2: y, stroke: design.accentColor, sw: 2 });
  y += 30;

  if (design.subtitleText) {
    els.push({ k: "text", x: cx, y, text: fillPlaceholders(design.subtitleText, d), size: 13, weight: "italic", color: muted, anchor: "middle", opacity: 0.75 });
    y += 46;
  } else y += 24;

  const nameSize = fitSize(d.recipientName, 38, 20, cw - 40, font, "bold");
  els.push({ k: "text", x: cx, y, text: d.recipientName, size: nameSize, weight: "bold", color: design.textColor, anchor: "middle" });
  y += 14;
  els.push({ k: "line", x1: cx - 190, y1: y, x2: cx + 190, y2: y, stroke: design.accentColor, sw: 1 });
  y += 26;

  const body = fillPlaceholders(design.bodyText || d.description, d);
  const bodyLines = wrapText(body, 12.5, cw - 50, font).slice(0, 4);
  for (const ln of bodyLines) {
    els.push({ k: "text", x: cx, y, text: ln, size: 12.5, weight: "regular", color: design.textColor, anchor: "middle", opacity: 0.9 });
    y += 18;
  }
  if (design.customText) {
    const custom = wrapText(fillPlaceholders(design.customText, d), 10.5, cw - 60, font, "italic").slice(0, 2);
    y += 2;
    for (const ln of custom) {
      els.push({ k: "text", x: cx, y, text: ln, size: 10.5, weight: "italic", color: muted, anchor: "middle", opacity: 0.8 });
      y += 15;
    }
  }

  y += 8;
  els.push({ k: "text", x: cx, y, text: d.rawPlaceholders ? "{{details}}" : detailsLine(d, design.showExpiry), size: 9.5, weight: "regular", color: design.textColor, anchor: "middle", opacity: 0.75 });

  const sigs = design.signatures.slice(0, 3);
  const lineY = H - 96;
  const spread = modern ? (sigs.length === 3 ? 175 : 140) : sigs.length === 3 ? 200 : 150;
  const slots = sigs.length === 1 ? [cx] : sigs.length === 2 ? [cx - spread, cx + spread] : [cx - spread, cx, cx + spread];
  sigs.forEach((s, i) => {
    const sx = slots[i];
    if (s.image) els.push({ k: "image", src: s.image, x: sx - 60, y: lineY - 46, w: 120, h: 42, fit: "contain" });
    els.push({ k: "line", x1: sx - 72, y1: lineY, x2: sx + 72, y2: lineY, stroke: design.textColor, sw: 0.8 });
    els.push({ k: "text", x: sx, y: lineY + 15, text: fillPlaceholders(s.name, d), size: 10.5, weight: "bold", color: design.textColor, anchor: "middle" });
    els.push({ k: "text", x: sx, y: lineY + 28, text: fillPlaceholders(s.designation, d), size: 8.5, weight: "regular", color: muted, anchor: "middle", opacity: 0.75 });
  });

  if (design.showSeal) {
    const sx = modern ? W - 92 : 112;
    const sy = H - 108;
    els.push({ k: "circle", cx: sx, cy: sy, r: 40, fill: design.accentColor });
    els.push({ k: "circle", cx: sx, cy: sy, r: 34, stroke: "#ffffff", sw: 1.2 });
    els.push({ k: "circle", cx: sx, cy: sy, r: 30, stroke: "#ffffff", sw: 0.5 });
    els.push({ k: "text", x: sx, y: sy + 3, text: d.rawPlaceholders ? "{{initials}}" : initials(d.organizationName) || "AV", size: 17, weight: "bold", color: "#ffffff", anchor: "middle" });
    els.push({ k: "text", x: sx, y: sy + 16, text: "CERTIFIED", size: 6.5, weight: "bold", color: "#ffffff", anchor: "middle", spacing: 1.2 });
  }

  if (!modern && design.showQr) {
    const size = 78;
    const qx = W - 40 - size;
    const qy = H - 42 - size;
    els.push({ k: "rect", x: qx - 4, y: qy - 4, w: size + 8, h: size + 8, fill: "#ffffff" });
    els.push({ k: "qr", x: qx, y: qy, size, value: d.verificationUrl, fg: "#0f172a", bg: "#ffffff" });
    els.push({ k: "text", x: qx + size / 2, y: qy + size + 12, text: "SCAN TO VERIFY", size: 6, weight: "bold", color: muted, anchor: "middle", spacing: 1 });
  }
  if (design.footerText) {
    els.push({ k: "text", x: cx, y: H - 58, text: fillPlaceholders(design.footerText, d), size: 8.5, weight: "italic", color: muted, anchor: "middle", opacity: 0.75 });
  }
  if (design.showCertificateId && !modern) {
    els.push({ k: "text", x: cx, y: H - 44, text: `Certificate ID: ${d.certificateNumber}`, size: 8.5, weight: "bold", color: muted, anchor: "middle", opacity: 0.85 });
  }
  els.push({
    k: "text", x: cx, y: H - 32, text: `Verify authenticity at ${d.verificationUrl.replace(/\?.*$/, "")}`,
    size: 7, weight: "regular", color: muted, anchor: "middle", opacity: 0.6,
  });

  if (d.watermark) els.push({ k: "watermark", text: d.watermark, color: d.watermark === "DRAFT" ? "#64748b" : "#dc2626", w: W, h: H });

  return els.map((e) => (e.k === "text" && !e.family ? { ...e, family: font } : e));
}

export const FONT_STACKS: Record<string, string> = Object.fromEntries(Object.entries(FONTS).map(([k, v]) => [k, v.css]));

// ---------------------------------------------------------------------------------------------
// Background geometry shared by the SVG and PDF renderers
// ---------------------------------------------------------------------------------------------

/** End points of a linear gradient axis through the box centre, long enough to reach every corner. */
export function gradientAxis(x: number, y: number, w: number, h: number, angle: number) {
  const a = (angle * Math.PI) / 180;
  const half = (Math.abs(w * Math.cos(a)) + Math.abs(h * Math.sin(a))) / 2;
  const cx = x + w / 2;
  const cy = y + h / 2;
  return { x1: cx - Math.cos(a) * half, y1: cy - Math.sin(a) * half, x2: cx + Math.cos(a) * half, y2: cy + Math.sin(a) * half, length: half * 2 };
}

function hexParts(hex: string) {
  const n = parseInt(hex.replace("#", "").slice(0, 6), 16) || 0;
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** Colour at position t (0..1) along gradient stops. */
export function gradientColorAt(stops: [number, string][], t: number) {
  const s = [...stops].sort((a, b) => a[0] - b[0]);
  if (t <= s[0][0]) return s[0][1];
  for (let i = 1; i < s.length; i++) {
    if (t <= s[i][0]) {
      const k = (t - s[i - 1][0]) / (s[i][0] - s[i - 1][0] || 1);
      const a = hexParts(s[i - 1][1]);
      const b = hexParts(s[i][1]);
      return `#${a.map((v, j) => Math.round(v + (b[j] - v) * k).toString(16).padStart(2, "0")).join("")}`;
    }
  }
  return s[s.length - 1][1];
}

/** Pattern line/dot geometry for a page; used by the PDF renderer (the SVG uses native <pattern> tiles with the same spacing). */
export function patternShapes(e: { x: number; y: number; w: number; h: number; kind: PatternKind; size: number }) {
  const { x, y, w, h, size } = e;
  const lines: [number, number, number, number][] = [];
  const dots: [number, number][] = [];
  const rings: number[] = [];
  const sw = Math.max(0.4, size * 0.04);
  if (e.kind === "dots") for (let px = x + size / 2; px < x + w; px += size) for (let py = y + size / 2; py < y + h; py += size) dots.push([px, py]);
  if (e.kind === "grid" || e.kind === "lines") for (let py = y + size; py < y + h; py += size) lines.push([x, py, x + w, py]);
  if (e.kind === "grid") for (let px = x + size; px < x + w; px += size) lines.push([px, y, px, y + h]);
  if (e.kind === "diagonal" || e.kind === "crosshatch") {
    const step = size * Math.SQRT2;
    for (let px = x - h; px < x + w; px += step) lines.push([px, y + h, px + h, y]);
    if (e.kind === "crosshatch") for (let px = x - h; px < x + w; px += step) lines.push([px, y, px + h, y + h]);
  }
  if (e.kind === "rings") for (let r = size; r < Math.hypot(w, h) / 2; r += size) rings.push(r);
  return { lines, dots, rings, sw, dotR: Math.max(0.6, size * 0.12) };
}
