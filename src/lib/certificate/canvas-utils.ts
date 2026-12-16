import type { CanvasDesign, CanvasElement, CanvasElementType } from "@/lib/types";
import { layoutText, type RenderData } from "./layout";

export function uid() {
  return Math.random().toString(36).slice(2, 10);
}

export const PAGE_SIZES = [
  { key: "a4-l", label: "A4 Landscape", w: 842, h: 595 },
  { key: "a4-p", label: "A4 Portrait", w: 595, h: 842 },
  { key: "letter-l", label: "US Letter Landscape", w: 792, h: 612 },
  { key: "letter-p", label: "US Letter Portrait", w: 612, h: 792 },
  { key: "square", label: "Square (badge)", w: 700, h: 700 },
] as const;

export const SAMPLE_DATA: RenderData = {
  certificateNumber: "CERT-2026-8F7A91C4",
  recipientName: "John Smith",
  title: "Advanced Web Development",
  description: "Awarded for successfully completing the Advanced Web Development programme.",
  courseName: "Advanced Web Development",
  courseDuration: "12 weeks",
  grade: "A",
  credentialLevel: "Professional",
  issuedAt: "2026-08-10",
  expiresAt: "2028-08-10",
  issuerName: "Sarah Mitchell",
  issuerDesignation: "Director of Programs",
  organizationName: "Your Organization",
  organizationLogo: null,
  verificationUrl: "https://aiveera.app/verify/CERT-2026-8F7A91C4",
};

export const DYNAMIC_FIELDS: { token: string; label: string; sample: string; group: string }[] = [
  { token: "{{recipient}}", label: "Recipient name", sample: "John Smith", group: "Recipient" },
  { token: "{{title}}", label: "Certificate title", sample: "Advanced Web Development", group: "Certificate" },
  { token: "{{course}}", label: "Course / program", sample: "Advanced Web Development", group: "Certificate" },
  { token: "{{description}}", label: "Description", sample: "Awarded for successfully…", group: "Certificate" },
  { token: "{{duration}}", label: "Course duration", sample: "12 weeks", group: "Certificate" },
  { token: "{{grade}}", label: "Score / grade", sample: "A", group: "Certificate" },
  { token: "{{level}}", label: "Credential level", sample: "Professional", group: "Certificate" },
  { token: "{{issueDate}}", label: "Issue date", sample: "August 10, 2026", group: "Dates" },
  { token: "{{expiryDate}}", label: "Expiration date", sample: "August 10, 2028", group: "Dates" },
  { token: "{{validUntil}}", label: "“Valid until …” (blank if none)", sample: "Valid until August 10, 2028", group: "Dates" },
  { token: "{{details}}", label: "Details line (dates • grade…)", sample: "Issued … • Valid until … • Grade: A", group: "Dates" },
  { token: "{{issuerName}}", label: "Issuer name", sample: "Sarah Mitchell", group: "Issuer" },
  { token: "{{issuerDesignation}}", label: "Issuer designation", sample: "Director of Programs", group: "Issuer" },
  { token: "{{organization}}", label: "Organization name", sample: "Your Organization", group: "Issuer" },
  { token: "{{initials}}", label: "Organization initials", sample: "YO", group: "Issuer" },
  { token: "{{certificateId}}", label: "Certificate ID", sample: "CERT-2026-8F7A91C4", group: "Verification" },
  { token: "{{verifyUrl}}", label: "Verification URL", sample: "https://…/verify/CERT-…", group: "Verification" },
];

export const PALETTE = [
  "#000000", "#1f2937", "#475569", "#94a3b8", "#e2e8f0", "#ffffff",
  "#7f1d1d", "#b91c1c", "#ef4444", "#f97316", "#f59e0b", "#d4a017",
  "#b8860b", "#a16207", "#065f46", "#10b981", "#14b8a6", "#06b6d4",
  "#0ea5e9", "#1e3a8a", "#2563eb", "#1d4ed8", "#7c3aed", "#db2777",
  "#fdf8f0", "#fffdf7", "#fef3c7", "#ecfdf5", "#eef2ff", "#0f172a",
];

type Partial2 = Partial<CanvasElement>;

export function makeElement(type: CanvasElementType, page: { width: number; height: number }, props: Partial2 = {}): CanvasElement {
  const base = { id: uid(), type, rotation: 0, opacity: 1 };
  const center = (w: number, h: number) => ({ x: (page.width - w) / 2, y: (page.height - h) / 2, w, h });
  let el: CanvasElement;
  switch (type) {
    case "text":
      el = { ...base, ...center(360, 30), text: "Add your text", font: "sans", fontSize: 22, color: "#1f2937", align: "center", lineHeight: 1.25, letterSpacing: 0 };
      break;
    case "rect":
      el = { ...base, ...center(200, 120), fill: "#1d4ed8", stroke: null, strokeWidth: 0, radius: 0 };
      break;
    case "ellipse":
      el = { ...base, ...center(140, 140), fill: "#06b6d4", stroke: null, strokeWidth: 0 };
      break;
    case "line":
      el = { ...base, ...center(240, 8), stroke: "#1f2937", strokeWidth: 2 };
      break;
    case "image":
      el = { ...base, ...center(220, 160), src: "", fit: "contain" };
      break;
    case "logo":
      el = { ...base, ...center(120, 70), name: "Organization logo" };
      break;
    case "qr":
      el = { ...base, ...center(90, 90), fg: "#0f172a", bg: "#ffffff", name: "Verification QR" };
      break;
    case "seal":
      el = { ...base, ...center(96, 96), fill: "#b8860b", color: "#ffffff", text: "{{initials}}", subtext: "CERTIFIED", font: "serif", name: "Seal" };
      break;
    case "signature":
      el = { ...base, ...center(200, 90), signatoryId: null, font: "lora", fontSize: 12, color: "#1f2937", fill: "#64748b", stroke: "#334155", strokeWidth: 0.8, name: "Signature slot" };
      break;
  }
  el = { ...el, ...props };
  if (el.type === "text") el.h = textHeight(el);
  return el;
}

export function textHeight(el: CanvasElement) {
  return Math.max(8, Math.ceil(layoutText(el, SAMPLE_DATA).height));
}

export const ELEMENT_LABELS: Record<CanvasElementType, string> = {
  text: "Text", rect: "Rectangle", ellipse: "Ellipse", line: "Line", image: "Image", logo: "Logo", qr: "QR code", seal: "Seal", signature: "Signature slot",
};

export function elementLabel(el: CanvasElement) {
  if (el.name) return el.name;
  if (el.type === "text") return (el.text ?? "").replace(/\s+/g, " ").slice(0, 28) || "Text";
  return ELEMENT_LABELS[el.type];
}

/** Colors already used in a design (Canva "Document colors"). */
export function documentColors(c: CanvasDesign) {
  const set = new Set<string>([c.background.toLowerCase()]);
  const g = c.backgroundGradient;
  const add = (v: string | null | undefined) => { if (v && /^#[0-9a-f]{6}$/i.test(v)) set.add(v.toLowerCase()); };
  if (g) [g.from, g.via, g.to].forEach(add);
  add(c.backgroundPattern?.color);
  for (const e of c.elements) [e.fill, e.stroke, e.color, e.fg, e.bg, e.shadowColor, e.tint].forEach(add);
  return [...set].slice(0, 24);
}
