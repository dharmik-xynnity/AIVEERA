import type { CanvasDesign, CanvasElement, FontKey, TemplateDesign } from "@/lib/types";
import { buildLayout, estimateWidth, type LayoutElement, type RenderData } from "./layout";
import { textHeight, uid } from "./canvas-utils";

// ---------------------------------------------------------------- element builders (native, editable elements)
type P = Partial<CanvasElement>;
const base = (p: P): CanvasElement => ({ id: uid(), type: "rect", x: 0, y: 0, w: 10, h: 10, rotation: 0, opacity: 1, ...p });
const T = (text: string, x: number, y: number, w: number, font: FontKey, size: number, color: string, p: P = {}): CanvasElement => {
  const el = base({ type: "text", text, x, y, w, font, fontSize: size, color, align: "center", lineHeight: 1.25, letterSpacing: 0, ...p });
  el.h = textHeight(el);
  return el;
};
const R = (x: number, y: number, w: number, h: number, p: P): CanvasElement => base({ type: "rect", x, y, w, h, fill: null, stroke: null, strokeWidth: 0, radius: 0, ...p });
const E = (x: number, y: number, w: number, h: number, p: P): CanvasElement => base({ type: "ellipse", x, y, w, h, fill: null, stroke: null, strokeWidth: 0, ...p });
const LOGO = (x: number, y: number, w: number, h: number): CanvasElement => base({ type: "logo", x, y, w, h, name: "Organization logo" });
const QR = (x: number, y: number, s: number, fg = "#0f172a", bg = "#ffffff"): CanvasElement => base({ type: "qr", x, y, w: s, h: s, fg, bg, name: "Verification QR" });
const SEAL = (x: number, y: number, s: number, fill: string, font: FontKey): CanvasElement =>
  base({ type: "seal", x, y, w: s, h: s, fill, color: "#ffffff", text: "{{initials}}", subtext: "CERTIFIED", font, name: "Seal" });

/** Generic canvas helpers used by the Studio: an empty page, and conversion of legacy preset-layout designs. */

export function blankCanvas(w = 842, h = 595): CanvasDesign {
  return { width: w, height: h, background: "#ffffff", backgroundImage: null, backgroundOpacity: 1, elements: [] };
}

const TOKEN_DATA: RenderData = {
  certificateNumber: "{{certificateId}}", recipientName: "{{recipient}}", title: "{{title}}", description: "{{description}}", courseName: "{{course}}",
  courseDuration: null, grade: null, credentialLevel: null, issuedAt: "2026-01-01", expiresAt: null, issuerName: "{{issuerName}}",
  issuerDesignation: "{{issuerDesignation}}", organizationName: "{{organization}}", organizationLogo: "__LOGO__", verificationUrl: "https://aiveera.app/verify/TOKEN",
  rawPlaceholders: true,
};

/** Converts a preset-layout template into editable free-form elements (placeholders are preserved). */
export function designToCanvas(design: TemplateDesign): CanvasDesign {
  if (design.canvas) return structuredClone(design.canvas);
  const prims = buildLayout({ ...design, canvas: null }, TOKEN_DATA);
  const W = 842;
  const H = 595;
  const out: CanvasDesign = { width: W, height: H, background: design.backgroundColor, backgroundImage: design.backgroundImage, backgroundOpacity: 0.25, elements: [] };
  const circles = prims.filter((p): p is Extract<LayoutElement, { k: "circle" }> => p.k === "circle");
  const seals = circles.filter((c) => c.fill && c.r >= 20);
  const inSeal = (x: number, y: number) => seals.some((s) => Math.hypot(s.cx - x, s.cy - y) <= s.r + 1);
  let pendingBody: CanvasElement | null = null;

  prims.forEach((p, i) => {
    if (i === 0 && p.k === "rect") return;
    if (p.k === "image" && p.fit === "cover") return;
    switch (p.k) {
      case "rect":
        out.elements.push(R(p.x, p.y, p.w, p.h, { fill: p.fill ?? null, stroke: p.stroke ?? null, strokeWidth: p.stroke ? p.sw ?? 1 : 0 }));
        break;
      case "line": {
        const len = Math.hypot(p.x2 - p.x1, p.y2 - p.y1);
        const mx = (p.x1 + p.x2) / 2;
        const my = (p.y1 + p.y2) / 2;
        const h = Math.max(4, p.sw + 4);
        out.elements.push(base({ type: "line", x: mx - len / 2, y: my - h / 2, w: len, h, stroke: p.stroke, strokeWidth: p.sw, rotation: (Math.atan2(p.y2 - p.y1, p.x2 - p.x1) * 180) / Math.PI }));
        break;
      }
      case "circle":
        if (seals.includes(p)) out.elements.push(SEAL(p.cx - p.r, p.cy - p.r, p.r * 2, p.fill!, design.fontFamily as FontKey));
        else if (!inSeal(p.cx, p.cy)) out.elements.push(E(p.cx - p.r, p.cy - p.r, p.r * 2, p.r * 2, { fill: p.fill ?? null, stroke: p.stroke ?? null, strokeWidth: p.sw ?? 0 }));
        break;
      case "image":
        out.elements.push(p.src === "__LOGO__" ? LOGO(p.x, p.y, p.w, p.h) : base({ type: "image", x: p.x, y: p.y, w: p.w, h: p.h, src: p.src, fit: p.fit }));
        break;
      case "qr":
        out.elements.push(QR(p.x, p.y, p.size, p.fg, p.bg));
        break;
      case "text": {
        if (inSeal(p.x, p.y)) break;
        let text = p.text;
        if (text.startsWith("Verify authenticity at")) text = "Verify authenticity at {{verifyUrl}}";
        const font = (p.family ?? design.fontFamily) as FontKey;
        const bold = p.weight === "bold";
        const italic = p.weight === "italic";
        // merge wrapped body lines back into a single paragraph
        if (pendingBody && pendingBody.fontSize === p.size && Math.abs(pendingBody.x + pendingBody.w / 2 - p.x) < 1 && p.y - (pendingBody.y + (pendingBody.h ?? 0)) < p.size * 1.2) {
          pendingBody.text = `${pendingBody.text} ${text}`;
          pendingBody.lineHeight = 1.44;
          pendingBody.h = textHeight(pendingBody);
          break;
        }
        const variable = /\{\{(recipient|title)\}\}/i.test(text);
        const est = estimateWidth(text, p.size, font, bold ? "bold" : "regular", p.spacing ?? 0);
        const w = p.anchor === "middle" ? Math.min(W - 60, Math.max(variable ? 560 : 60, est * 1.15 + 30)) : Math.max(60, est * 1.15 + 20);
        const x = p.anchor === "middle" ? p.x - w / 2 : p.anchor === "end" ? p.x - w : p.x;
        const lineBox = p.size * 1.25;
        const el = T(text, x, p.y - p.size * 0.8 - (lineBox - p.size) / 2, w, font, p.size, p.color, {
          bold, italic, letterSpacing: p.spacing ?? 0, opacity: p.opacity ?? 1, autoFit: variable, align: p.anchor === "start" ? "left" : p.anchor === "end" ? "right" : "center",
        });
        const isBody = !variable && p.size >= 10 && p.size <= 14 && !bold && /\s/.test(text) && est > 300;
        if (isBody) {
          el.w = 540;
          el.x = p.x - 270;
          el.h = textHeight(el);
        }
        pendingBody = isBody ? el : null;
        out.elements.push(el);
        break;
      }
    }
  });
  return out;
}
