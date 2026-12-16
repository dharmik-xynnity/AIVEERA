import QRCode from "qrcode";
import fontkit from "@pdf-lib/fontkit";
import { INVISIBLE_ADVANCE, MultiScriptFonts, invisibleText, needsShaping, outlineFor, type TextRun } from "./pdf-fonts";
import { hanScript } from "./fonts";
import {
  PDFDocument, rgb, degrees, pushGraphicsState, popGraphicsState, setCharacterSpacing, translate, rotateDegrees, rectangle, clip, endPath,
  beginText, endText, setFontAndSize, setTextRenderingMode, setTextMatrix, setCharacterSqueeze, showText, TextRenderingMode,
  type PDFFont, type PDFName, type PDFPage, type PDFImage, type PDFRef,
} from "pdf-lib";
import type { Certificate, FontKey, Organization } from "@/lib/types";
import { buildLayout, gradientAxis, gradientColorAt, pageSize, patternShapes, type LayoutElement, type RenderData, type TextShadow } from "./layout";
import { toRenderData } from "./render-data";
import { addSignaturePlaceholder, signatureSize, signPreparedPdf, type PdfSigner } from "@/lib/pdf-signing/pades";

function hexToRgb(hex: string) {
  const h = hex.replace("#", "");
  const full = h.length === 3 ? h.split("").map((c) => c + c).join("") : h.padEnd(6, "0");
  const n = parseInt(full.slice(0, 6), 16) || 0;
  return rgb(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255);
}

type FontBook = MultiScriptFonts;

async function embedDataUrl(doc: PDFDocument, src: string, cache: Map<string, PDFImage | null>) {
  if (cache.has(src)) return cache.get(src)!;
  let img: PDFImage | null = null;
  try {
    const m = /^data:image\/(png|jpe?g);base64,(.+)$/i.exec(src);
    if (m) {
      const bytes = Buffer.from(m[2], "base64");
      img = m[1].toLowerCase() === "png" ? await doc.embedPng(bytes) : await doc.embedJpg(bytes);
    }
  } catch {
    img = null;
  }
  cache.set(src, img);
  return img;
}

const textLayerNames = new WeakMap<PDFPage, PDFName>();

/** Puts selectable, searchable text (invisible) over a run that is drawn as outlines. */
function drawTextLayer(page: PDFPage, font: PDFRef, text: string, x: number, y: number, size: number, width: number) {
  const { codes, units } = invisibleText(text);
  if (!units || width <= 0) return;
  let name = textLayerNames.get(page);
  if (!name) {
    name = page.node.newFontDictionary("AiveeraText", font);
    textLayerNames.set(page, name);
  }
  page.pushOperators(
    pushGraphicsState(), beginText(), setTextRenderingMode(TextRenderingMode.Invisible), setFontAndSize(name, size),
    setCharacterSqueeze((width / (units * INVISIBLE_ADVANCE * size)) * 100), setTextMatrix(1, 0, 0, 1, x, y), showText(codes), endText(), popGraphicsState(),
  );
}

/** Draws text that may mix scripts: consecutive runs, each with the font that covers it. */
function drawRuns(
  page: PDFPage,
  resolved: { runs: TextRun[]; rtl: boolean },
  o: { x: number; y: number; size: number; spacing: number; anchor?: "start" | "middle" | "end"; color: string; opacity: number; shadow?: TextShadow },
  Y: (y: number) => number,
  textFont: PDFRef | null,
) {
  const runs = resolved.rtl ? [...resolved.runs].reverse() : resolved.runs;
  const outlines = runs.map((run) => outlineFor(run, o.size));
  const widths = runs.map((run, i) => outlines[i]?.width ?? run.font.widthOfTextAtSize(run.text, o.size) + o.spacing * Math.max(0, Array.from(run.text).length - 1));
  const total = widths.reduce((a, b) => a + b, 0) + o.spacing * Math.max(0, runs.length - 1);
  const x0 = o.anchor === "middle" ? o.x - total / 2 : o.anchor === "end" ? o.x - total : o.x;
  drawWithShadow(o.shadow, o.opacity, o.color, (dx, dy, color, opacity) => {
    let x = x0;
    runs.forEach((run, i) => {
      const outline = outlines[i];
      if (outline) {
        if (outline.path) page.drawSvgPath(outline.path, { x: x + dx, y: Y(o.y + dy), color: hexToRgb(color), opacity, borderWidth: 0 });
      } else {
        if (o.spacing) page.pushOperators(pushGraphicsState(), setCharacterSpacing(o.spacing));
        page.drawText(run.text, { x: x + dx, y: Y(o.y + dy), size: o.size, font: run.font, color: hexToRgb(color), opacity });
        if (o.spacing) page.pushOperators(setCharacterSpacing(0), popGraphicsState());
      }
      x += widths[i] + o.spacing;
    });
  });
  if (!textFont) return;
  let x = x0;
  runs.forEach((run, i) => {
    if (outlines[i]) drawTextLayer(page, textFont, run.text, x, Y(o.y), o.size, widths[i]);
    x += widths[i] + o.spacing;
  });
}

function roundedRectPath(x: number, y: number, w: number, h: number, r: number) {
  const rr = Math.min(r, w / 2, h / 2);
  return `M${x + rr} ${y} H${x + w - rr} A${rr} ${rr} 0 0 1 ${x + w} ${y + rr} V${y + h - rr} A${rr} ${rr} 0 0 1 ${x + w - rr} ${y + h} H${x + rr} A${rr} ${rr} 0 0 1 ${x} ${y + h - rr} V${y + rr} A${rr} ${rr} 0 0 1 ${x + rr} ${y} Z`;
}

/**
 * Draws a text run with an optional drop shadow. PDF has no blur filter, so a blurred shadow is approximated by
 * stacking low-opacity copies on two rings around the offset; the combined coverage at the centre equals the
 * requested shadow opacity and falls off towards the blur radius.
 */
function drawWithShadow(
  shadow: TextShadow | undefined, opacity: number, color: string,
  run: (dx: number, dy: number, color: string, opacity: number) => void,
) {
  if (shadow && shadow.opacity > 0) {
    const target = Math.min(1, shadow.opacity * opacity);
    const blur = Math.max(0, shadow.blur);
    const offsets: [number, number][] = [[0, 0]];
    if (blur > 0.5) {
      const rings = blur > 6 ? [[blur * 0.2, 8], [blur * 0.42, 12], [blur * 0.66, 18]] as const : [[blur * 0.3, 6], [blur * 0.6, 10]] as const;
      for (const [radius, n] of rings)
        for (let k = 0; k < n; k++) offsets.push([radius * Math.cos((2 * Math.PI * k) / n), radius * Math.sin((2 * Math.PI * k) / n)]);
    }
    const each = offsets.length === 1 ? target : 1 - Math.pow(1 - target, 1 / (offsets.length * 0.55));
    for (const [ox, oy] of offsets) run(shadow.dx + ox, shadow.dy + oy, shadow.color, Math.min(1, each));
  }
  run(0, 0, color, opacity);
}

async function drawCertificatePage(doc: PDFDocument, cert: Certificate, data: RenderData, fonts: FontBook) {
  const design = cert.design;
  const { w: PW, h: PH } = pageSize(design);
  const page: PDFPage = doc.addPage([PW, PH]);
  const images = new Map<string, PDFImage | null>();
  const Y = (top: number) => PH - top;
  const defaultFamily = design.fontFamily as FontKey;

  const layout = buildLayout(design, data);
  const textsOf = (els: LayoutElement[]): string => els.map((e) => (e.k === "group" ? textsOf(e.children) : "text" in e ? e.text : "")).join(" ");
  fonts.han = hanScript(textsOf(layout));
  const drawText = async (text: string, family: FontKey, bold: boolean, italic: boolean, o: Parameters<typeof drawRuns>[2]) => {
    const resolved = await fonts.runs(text, family, bold, italic);
    drawRuns(page, resolved, o, Y, resolved.runs.some((r) => r.outline) ? await fonts.invisibleTextFont() : null);
  };

  const draw = async (e: LayoutElement): Promise<void> => {
    switch (e.k) {
      case "rect": {
        const fill = e.fill ? hexToRgb(e.fill) : undefined;
        const stroke = e.stroke && (e.sw ?? 0) > 0 ? hexToRgb(e.stroke) : undefined;
        if (!fill && !stroke) break;
        if (e.rx && e.rx > 0) {
          page.drawSvgPath(roundedRectPath(e.x, e.y, e.w, e.h, e.rx), { x: 0, y: PH, color: fill, borderColor: stroke, borderWidth: stroke ? e.sw : 0, opacity: e.opacity, borderOpacity: e.opacity });
        } else {
          page.drawRectangle({ x: e.x, y: Y(e.y + e.h), width: e.w, height: e.h, color: fill, borderColor: stroke, borderWidth: stroke ? e.sw ?? 1 : 0, opacity: e.opacity, borderOpacity: e.opacity });
        }
        break;
      }
      case "ellipse": {
        const fill = e.fill ? hexToRgb(e.fill) : undefined;
        const stroke = e.stroke && (e.sw ?? 0) > 0 ? hexToRgb(e.stroke) : undefined;
        if (!fill && !stroke) break;
        page.drawEllipse({ x: e.cx, y: Y(e.cy), xScale: e.rx, yScale: e.ry, color: fill, borderColor: stroke, borderWidth: stroke ? e.sw : 0, opacity: e.opacity, borderOpacity: e.opacity });
        break;
      }
      case "line":
        page.drawLine({ start: { x: e.x1, y: Y(e.y1) }, end: { x: e.x2, y: Y(e.y2) }, thickness: e.sw, color: hexToRgb(e.stroke), opacity: e.opacity });
        break;
      case "circle":
        page.drawCircle({ x: e.cx, y: Y(e.cy), size: e.r, color: e.fill ? hexToRgb(e.fill) : undefined, borderColor: e.stroke ? hexToRgb(e.stroke) : undefined, borderWidth: e.stroke ? e.sw ?? 1 : 0 });
        break;
      case "text": {
        const bold = e.bold ?? e.weight === "bold";
        const italic = e.italic ?? e.weight === "italic";
        if (!e.text.trim()) break;
        await drawText(e.text, e.family ?? defaultFamily, bold, italic, {
          x: e.x, y: e.y, size: e.size, spacing: e.spacing ?? 0, anchor: e.anchor, color: e.color, opacity: e.opacity ?? 1, shadow: e.shadow,
        });
        break;
      }
      case "arcText": {
        const bold = e.bold ?? e.weight === "bold";
        const italic = e.italic ?? e.weight === "italic";
        if (!e.text.trim()) break;
        if (needsShaping(e.text)) {
          // scripts that join or reorder glyphs can't be placed letter by letter on a curve: draw them straight at the apex
          await drawText(e.text, e.family ?? defaultFamily, bold, italic, { x: e.cx, y: e.up ? e.cy - e.r : e.cy + e.r, size: e.size, spacing: 0, anchor: "middle", color: e.color, opacity: e.opacity ?? 1, shadow: e.shadow });
          break;
        }
        const resolved = await fonts.runs(e.text, e.family ?? defaultFamily, bold, italic);
        const charFonts = resolved.runs.flatMap((run) => Array.from(run.text).map((ch) => ({ ch, font: run.font })));
        const chars = charFonts.map((c) => c.ch);
        const spacing = e.spacing ?? 0;
        const widths = charFonts.map((c) => c.font.widthOfTextAtSize(c.ch, e.size) + spacing);
        const total = widths.reduce((s2, w) => s2 + w, 0) - spacing;
        // place each glyph by the arc length of its centre, measured from the apex
        const glyphs: { ch: string; font: PDFFont; x: number; y: number; rot: number }[] = [];
        let pos = -total / 2;
        chars.forEach((ch, i) => {
          const w = widths[i] - spacing;
          const a = (pos + w / 2) / e.r;
          pos += widths[i];
          if (ch === " ") return;
          // screen-space centre point and clockwise rotation of the glyph
          const px = e.cx + e.r * Math.sin(a);
          const py = e.up ? e.cy - e.r * Math.cos(a) : e.cy + e.r * Math.cos(a);
          const rot = e.up ? a : -a;
          glyphs.push({ ch, font: charFonts[i].font, x: px - (w / 2) * Math.cos(rot), y: py - (w / 2) * Math.sin(rot), rot });
        });
        const run = (dx: number, dy: number, color: string, opacity: number) => {
          const c = hexToRgb(color);
          for (const g of glyphs) page.drawText(g.ch, { x: g.x + dx, y: Y(g.y + dy), size: e.size, font: g.font, color: c, opacity, rotate: degrees((-g.rot * 180) / Math.PI) });
        };
        drawWithShadow(e.shadow, e.opacity ?? 1, e.color, run);
        break;
      }
      case "gradient": {
        page.pushOperators(pushGraphicsState(), rectangle(e.x, Y(e.y + e.h), e.w, e.h), clip(), endPath());
        if (e.type === "linear") {
          // thin overlapping bands perpendicular to the gradient axis
          const ax = gradientAxis(e.x, e.y, e.w, e.h, e.angle);
          const n = 160;
          const band = ax.length / n;
          const span = Math.hypot(e.w, e.h) * 2;
          const cx = e.x + e.w / 2;
          const cy = e.y + e.h / 2;
          page.pushOperators(pushGraphicsState(), translate(cx, Y(cy)), rotateDegrees(-e.angle));
          for (let k = 0; k < n; k++) {
            const t = (k + 0.5) / n;
            page.drawRectangle({ x: -ax.length / 2 + k * band, y: -span / 2, width: band + 0.6, height: span, color: hexToRgb(gradientColorAt(e.stops, t)) });
          }
          page.pushOperators(popGraphicsState());
        } else {
          // concentric ellipses from the outside in (matches SVG's bounding-box radial gradient)
          page.drawRectangle({ x: e.x, y: Y(e.y + e.h), width: e.w, height: e.h, color: hexToRgb(gradientColorAt(e.stops, 1)) });
          const n = 90;
          for (let k = n; k >= 1; k--) {
            const t = k / n;
            page.drawEllipse({ x: e.x + e.w / 2, y: Y(e.y + e.h / 2), xScale: (e.w / 2) * t, yScale: (e.h / 2) * t, color: hexToRgb(gradientColorAt(e.stops, t)) });
          }
        }
        page.pushOperators(popGraphicsState());
        break;
      }
      case "pattern": {
        const shapes = patternShapes(e);
        const c = hexToRgb(e.color);
        page.pushOperators(pushGraphicsState(), rectangle(e.x, Y(e.y + e.h), e.w, e.h), clip(), endPath());
        for (const [x1, y1, x2, y2] of shapes.lines) page.drawLine({ start: { x: x1, y: Y(y1) }, end: { x: x2, y: Y(y2) }, thickness: shapes.sw, color: c, opacity: e.opacity });
        for (const [x, y] of shapes.dots) page.drawCircle({ x, y: Y(y), size: shapes.dotR, color: c, opacity: e.opacity });
        for (const r of shapes.rings) page.drawCircle({ x: e.x + e.w / 2, y: Y(e.y + e.h / 2), size: r, borderColor: c, borderWidth: shapes.sw, borderOpacity: e.opacity });
        page.pushOperators(popGraphicsState());
        break;
      }
      case "image": {
        const img = await embedDataUrl(doc, e.src, images);
        if (!img) break;
        const ratio = img.width / img.height;
        let w = e.w;
        let h = e.h;
        if (e.fit === "contain") {
          if (w / h > ratio) w = h * ratio;
          else h = w / ratio;
          page.drawImage(img, { x: e.x + (e.w - w) / 2, y: Y(e.y + (e.h + h) / 2), width: w, height: h, opacity: e.opacity });
        } else {
          // cover: scale to fill, then clip to the box
          if (w / h > ratio) h = w / ratio;
          else w = h * ratio;
          page.pushOperators(pushGraphicsState(), rectangle(e.x, Y(e.y + e.h), e.w, e.h), clip(), endPath());
          page.drawImage(img, { x: e.x + (e.w - w) / 2, y: Y(e.y + (e.h + h) / 2), width: w, height: h, opacity: e.opacity });
          page.pushOperators(popGraphicsState());
        }
        break;
      }
      case "qr": {
        const qr = QRCode.create(e.value, { errorCorrectionLevel: "M" });
        const n = qr.modules.size;
        const cell = e.size / n;
        page.drawRectangle({ x: e.x, y: Y(e.y + e.size), width: e.size, height: e.size, color: hexToRgb(e.bg), opacity: e.opacity });
        const fg = hexToRgb(e.fg);
        for (let r = 0; r < n; r++)
          for (let c = 0; c < n; c++)
            if (qr.modules.get(r, c)) page.drawRectangle({ x: e.x + c * cell, y: Y(e.y + (r + 1) * cell), width: cell + 0.05, height: cell + 0.05, color: fg, opacity: e.opacity });
        break;
      }
      case "group": {
        const cy = Y(e.cy);
        page.pushOperators(pushGraphicsState(), translate(e.cx, cy), rotateDegrees(-e.rotate), translate(-e.cx, -cy));
        for (const c of e.children) await draw(c);
        page.pushOperators(popGraphicsState());
        break;
      }
      case "watermark": {
        const font = await fonts.primary("sans", true, false);
        const size = Math.min(e.w, e.h) * 0.185;
        const w = font.widthOfTextAtSize(e.text, size);
        const rad = (24 * Math.PI) / 180;
        const cxp = e.w / 2;
        const cyp = e.h / 2;
        page.drawText(e.text, {
          x: cxp - (w / 2) * Math.cos(rad) + 30 * Math.sin(rad),
          y: cyp - (w / 2) * Math.sin(rad) - 30 * Math.cos(rad),
          size, font, color: hexToRgb(e.color), opacity: 0.16, rotate: degrees(24),
        });
        break;
      }
    }
  };

  for (const e of layout) await draw(e);
}

function applyMetadata(doc: PDFDocument, cert: Certificate, org: Organization) {
  const issued = new Date(cert.issuedTimestamp ?? cert.createdAt);
  doc.setTitle(`${cert.title} — ${cert.recipientName}`);
  doc.setAuthor(org.name);
  doc.setSubject(cert.certificateNumber);
  doc.setKeywords(["aiveera", cert.certificateNumber, `fp:${cert.certificateHash ?? "draft"}`, cert.verificationUrl]);
  doc.setCreator("AIVEERA Certificate Platform");
  doc.setProducer("AIVEERA PDF Service");
  doc.setCreationDate(issued);
  doc.setModificationDate(issued);
}

async function newDoc() {
  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  return { doc, fonts: new MultiScriptFonts(doc) };
}

export interface PdfOptions {
  /** signs the PDF (PAdES, AV-70); see pdfSignerFor() */
  signer?: PdfSigner | null;
}

/**
 * Saves the document, signed when a signer is given. If signing fails the PDF is still delivered, unsigned (it
 * keeps the embedded fingerprint that /api/verify/pdf checks), so a signing outage never blocks downloads.
 */
async function finish(doc: PDFDocument, signer: PdfSigner | null | undefined, rebuild: () => Promise<PDFDocument>) {
  if (!signer) return doc.save();
  try {
    addSignaturePlaceholder(doc, signer.details, signatureSize(signer.chain, Boolean(signer.timestamp)));
    const { pdf } = await signPreparedPdf(await doc.save({ useObjectStreams: false }), signer);
    return pdf;
  } catch (error) {
    console.error("[pdf-signing] could not sign the PDF, delivering it unsigned:", (error as Error).message);
    return (await rebuild()).save();
  }
}

export async function renderCertificatePdf(cert: Certificate, org: Organization, options: PdfOptions = {}) {
  const build = async () => {
    const { doc, fonts } = await newDoc();
    await drawCertificatePage(doc, cert, toRenderData(cert, org, true), fonts);
    applyMetadata(doc, cert, org);
    return doc;
  };
  return finish(await build(), options.signer, build);
}

export async function renderBulkPdf(items: { cert: Certificate; org: Organization }[], options: PdfOptions = {}) {
  const build = async () => {
    const { doc, fonts } = await newDoc();
    for (const { cert, org } of items) await drawCertificatePage(doc, cert, toRenderData(cert, org, true), fonts);
    doc.setTitle(`Certificates (${items.length})`);
    doc.setCreator("AIVEERA Certificate Platform");
    return doc;
  };
  return finish(await build(), options.signer, build);
}

/** Reads AIVEERA metadata from an uploaded PDF (used by the public PDF integrity check). */
export async function readCertificatePdfMetadata(bytes: Uint8Array) {
  const doc = await PDFDocument.load(bytes, { updateMetadata: false, ignoreEncryption: true });
  const subject = doc.getSubject() ?? null;
  const keywords = doc.getKeywords() ?? "";
  const fp = /fp:([a-f0-9]{64})/i.exec(keywords)?.[1] ?? null;
  const num = /(CERT-\d{4}-[0-9A-Z]{8})/.exec(`${subject} ${keywords}`)?.[1] ?? null;
  return { certificateNumber: num, fingerprint: fp, producer: doc.getProducer() ?? null, pages: doc.getPageCount() };
}
