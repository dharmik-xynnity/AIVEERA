import { z } from "zod";
import { MAX_VECTOR_LENGTH } from "@/lib/certificate/library-art";
import type { FontKey } from "@/lib/types";
import { FONT_KEYS } from "@/lib/certificate/fonts";

/** Validation schemas for certificate designs — shared by organization templates and the platform template library. */

const color = z.string().regex(/^#[0-9a-fA-F]{6}$/);
const img = z
  .string()
  .regex(/^data:image\/(png|jpe?g);base64,[A-Za-z0-9+/=]+$/, "Images must be PNG or JPEG")
  .max(2_000_000, "Image too large (max ~1.5 MB)")
  .nullable();

export const designSchema = z.object({
  layout: z.enum(["classic", "modern", "minimal", "elegant"]),
  fontFamily: z.enum(["serif", "sans", "mono"]),
  primaryColor: color,
  accentColor: color,
  textColor: color,
  backgroundColor: color,
  backgroundImage: img,
  borderStyle: z.enum(["none", "single", "double", "ornate"]),
  borderColor: color,
  titleText: z.string().max(80),
  subtitleText: z.string().max(120),
  bodyText: z.string().max(400),
  customText: z.string().max(200),
  footerText: z.string().max(140),
  showLogo: z.boolean(),
  showQr: z.boolean(),
  showCertificateId: z.boolean(),
  showSeal: z.boolean(),
  showOrgName: z.boolean(),
  showExpiry: z.boolean(),
  signatures: z.array(z.object({ name: z.string().max(80), designation: z.string().max(80), image: img })).max(3),
  canvas: z.lazy(() => canvasSchema).nullable().optional(),
});

const num = z.number().finite().min(-5000).max(5000);
const optColor = color.nullable().optional();
const elementSchema = z.object({
  id: z.string().max(40),
  type: z.enum(["text", "rect", "ellipse", "line", "image", "logo", "qr", "seal", "signature"]),
  name: z.string().max(80).optional(),
  x: num, y: num, w: z.number().min(0.5).max(5000), h: z.number().min(0.5).max(5000),
  rotation: z.number().min(-360).max(360), opacity: z.number().min(0).max(1),
  locked: z.boolean().optional(), hidden: z.boolean().optional(),
  text: z.string().max(2000).optional(),
  font: z.enum(FONT_KEYS as [FontKey, ...FontKey[]]).optional(),
  curve: z.number().min(-100).max(100).optional(),
  shadowColor: optColor, shadowBlur: z.number().min(0).max(60).optional(), shadowDistance: z.number().min(0).max(80).optional(),
  shadowAngle: z.number().min(0).max(360).optional(), shadowOpacity: z.number().min(0).max(1).optional(),
  fontSize: z.number().min(1).max(400).optional(),
  bold: z.boolean().optional(), italic: z.boolean().optional(), uppercase: z.boolean().optional(), autoFit: z.boolean().optional(),
  color: optColor, align: z.enum(["left", "center", "right"]).optional(),
  letterSpacing: z.number().min(-20).max(100).optional(), lineHeight: z.number().min(0.5).max(5).optional(),
  fill: optColor, stroke: optColor, strokeWidth: z.number().min(0).max(200).optional(), radius: z.number().min(0).max(2500).optional(),
  src: z.union([img, z.literal("")]).optional(), fit: z.enum(["contain", "cover"]).optional(),
  fg: optColor, bg: optColor, subtext: z.string().max(60).optional(),
  source: z.enum(["upload", "library"]).optional(), vector: z.string().max(MAX_VECTOR_LENGTH).optional(),
  tint: optColor, emoji: z.string().max(16).optional(),
  signatoryId: z.string().max(40).nullable().optional(),
});
export const canvasSchema = z.object({
  width: z.number().min(100).max(3000),
  height: z.number().min(100).max(3000),
  background: color,
  backgroundImage: img,
  backgroundOpacity: z.number().min(0).max(1),
  backgroundFit: z.enum(["cover", "contain"]).optional(),
  backgroundGradient: z.object({
    type: z.enum(["linear", "radial"]), from: color, to: color, via: color.nullable().optional(), angle: z.number().min(0).max(360),
  }).nullable().optional(),
  backgroundPattern: z.object({
    kind: z.enum(["dots", "grid", "lines", "diagonal", "crosshatch", "rings"]), color, size: z.number().min(4).max(200), opacity: z.number().min(0).max(1),
  }).nullable().optional(),
  elements: z.array(elementSchema).max(400),
});

/** Saves a template from the Canva-style editor. Returns the template id (stays in the editor). */
