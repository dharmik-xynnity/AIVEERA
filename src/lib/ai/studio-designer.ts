import crypto from "node:crypto";
import sharp from "sharp";
import { blankCanvas } from "@/lib/certificate/canvas-core";
import { canvasSchema } from "@/lib/certificate/design-schema";
import { DYNAMIC_FIELDS, PAGE_SIZES } from "@/lib/certificate/canvas-utils";
import { FONT_KEYS } from "@/lib/certificate/fonts";
import { pageFormat, type LibraryItem } from "@/lib/certificate/library-types";
import type { CanvasDesign, CanvasElement, Database, Organization } from "@/lib/types";
import { agentAvailable, runAgent } from "./agents";
import { runCostUsd } from "./credits";
import { AiError, parseJsonReply, type ChatTurn } from "./providers";

/** Agents this feature uses (configured in Admin → AI configuration). */
export const STUDIO_AGENTS = { picker: "studio-template-picker", designer: "studio-designer", importer: "studio-design-importer" } as const;

export interface DesignTurn {
  prompt: string;
  summary: string;
}

export interface DesignAssistResult {
  canvas: CanvasDesign;
  summary: string;
  templateName: string | null;
  skipped: number;
  usage: RunUsage;
}

// ------------------------------------------------------------------------------------------- helpers
/** properties the model may change on an existing element */
const EDITABLE = new Set([
  "name", "x", "y", "w", "h", "rotation", "opacity", "hidden", "text", "font", "fontSize", "curve", "shadowColor", "shadowBlur", "shadowDistance",
  "shadowAngle", "shadowOpacity", "bold", "italic", "uppercase", "autoFit", "color", "align", "letterSpacing", "lineHeight", "fill", "stroke",
  "strokeWidth", "radius", "fit", "tint", "fg", "bg", "subtext",
]);
const ADDABLE_TYPES = new Set(["text", "rect", "ellipse", "line"]);

const round = (n: unknown) => (typeof n === "number" ? Math.round(n * 10) / 10 : n);

/** Compact, image-free view of a design for the model (images and vector art are large and not editable). */
function describeCanvas(canvas: CanvasDesign) {
  return {
    width: canvas.width,
    height: canvas.height,
    background: canvas.background,
    backgroundGradient: canvas.backgroundGradient ?? null,
    backgroundPattern: canvas.backgroundPattern ?? null,
    hasBackgroundImage: Boolean(canvas.backgroundImage),
    elements: canvas.elements.map((el) => {
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(el)) {
        if (v == null || k === "src" || k === "vector" || k === "locked") continue;
        out[k] = round(v);
      }
      if (el.type === "image") out.image = el.source === "library" ? "library art" : "uploaded image";
      return out;
    }),
  };
}

const COLOR_KEYS = ["color", "fill", "stroke", "tint", "fg", "bg", "shadowColor"] as const;
const RANGES: Record<string, [number, number]> = {
  fontSize: [1, 400], rotation: [-360, 360], opacity: [0, 1], strokeWidth: [0, 200], radius: [0, 2500], letterSpacing: [-20, 100],
  lineHeight: [0.5, 5], curve: [-100, 100], shadowBlur: [0, 60], shadowDistance: [0, 80], shadowAngle: [0, 360], shadowOpacity: [0, 1],
};

/** Repairs the small mistakes models make (short hex colours, unknown fonts, out-of-range numbers) instead of discarding the element. */
function sanitize(el: Record<string, unknown>) {
  for (const k of COLOR_KEYS) {
    const v = el[k];
    if (v == null) continue;
    if (typeof v !== "string") { delete el[k]; continue; }
    const short = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/i.exec(v);
    if (short) el[k] = `#${short[1]}${short[1]}${short[2]}${short[2]}${short[3]}${short[3]}`;
    else if (!/^#[0-9a-f]{6}$/i.test(v)) delete el[k];
  }
  for (const [k, [min, max]] of Object.entries(RANGES)) {
    if (k in el) {
      const n = Number(el[k]);
      if (Number.isFinite(n)) el[k] = Math.min(max, Math.max(min, n));
      else delete el[k];
    }
  }
  for (const k of ["x", "y", "w", "h"]) if (k in el) el[k] = Number(el[k]);
  if ("font" in el && !FONT_KEYS.includes(el.font as never)) el.font = "serif";
  if ("align" in el && !["left", "center", "right"].includes(String(el.align))) el.align = "center";
  if (typeof el.text === "string") el.text = el.text.slice(0, 2000);
  return el;
}

function clampBox(el: CanvasElement, canvas: CanvasDesign) {
  el.w = Math.min(Math.max(el.w, 1), canvas.width);
  el.h = Math.min(Math.max(el.h, 1), canvas.height);
  el.x = Math.min(Math.max(el.x, -el.w / 2), canvas.width - el.w / 2);
  el.y = Math.min(Math.max(el.y, -el.h / 2), canvas.height - el.h / 2);
}

interface DesignerReply {
  summary?: string;
  page?: Partial<Pick<CanvasDesign, "background" | "backgroundGradient" | "backgroundPattern">>;
  update?: Array<Record<string, unknown> & { id?: string }>;
  add?: Array<Record<string, unknown>>;
  remove?: string[];
}

/** Applies the model's edit operations; anything that fails validation is skipped rather than breaking the design. */
function applyReply(base: CanvasDesign, reply: DesignerReply): { canvas: CanvasDesign; skipped: number } {
  const canvas: CanvasDesign = structuredClone(base);
  let skipped = 0;

  if (reply.page && typeof reply.page === "object") {
    const candidate = { ...canvas };
    if (typeof reply.page.background === "string") candidate.background = reply.page.background;
    if ("backgroundGradient" in reply.page) candidate.backgroundGradient = reply.page.backgroundGradient ?? null;
    if ("backgroundPattern" in reply.page) candidate.backgroundPattern = reply.page.backgroundPattern ?? null;
    if (canvasSchema.safeParse(candidate).success) Object.assign(canvas, candidate);
    else skipped += 1;
  }

  const removeIds = new Set(Array.isArray(reply.remove) ? reply.remove.filter((id) => typeof id === "string") : []);
  canvas.elements = canvas.elements.filter((el) => !removeIds.has(el.id) || el.locked);

  const validElement = (el: CanvasElement) => canvasSchema.safeParse({ ...canvas, elements: [el] }).success;

  for (const patch of Array.isArray(reply.update) ? reply.update : []) {
    const index = canvas.elements.findIndex((el) => el.id === patch?.id);
    if (index === -1 || canvas.elements[index].locked) { skipped += 1; continue; }
    const next = { ...canvas.elements[index] } as unknown as Record<string, unknown>;
    for (const [k, v] of Object.entries(patch)) if (EDITABLE.has(k)) next[k] = v;
    const el = sanitize(next) as unknown as CanvasElement;
    clampBox(el, canvas);
    if (validElement(el)) canvas.elements[index] = el;
    else skipped += 1;
  }

  for (const raw of Array.isArray(reply.add) ? reply.add.slice(0, 30) : []) {
    if (!raw || !ADDABLE_TYPES.has(String(raw.type))) { skipped += 1; continue; }
    const el: Record<string, unknown> = { rotation: 0, opacity: 1 };
    for (const [k, v] of Object.entries(raw)) if (EDITABLE.has(k) || k === "type") el[k] = v;
    el.id = `ai_${crypto.randomBytes(5).toString("hex")}`;
    if (el.type === "text") {
      el.font ??= FONT_KEYS.includes("serif") ? "serif" : FONT_KEYS[0];
      el.fontSize ??= 16;
      el.color ??= "#1F2937";
      el.align ??= "center";
      el.text ??= "";
    }
    const typed = sanitize(el) as unknown as CanvasElement;
    if (typeof typed.x !== "number" || typeof typed.y !== "number" || typeof typed.w !== "number" || typeof typed.h !== "number") { skipped += 1; continue; }
    clampBox(typed, canvas);
    if (validElement(typed)) canvas.elements.push(typed);
    else skipped += 1;
  }

  const final = canvasSchema.safeParse(canvas);
  if (!final.success) throw new AiError("The suggested design was not valid. Try rephrasing your request.", "invalid_output");
  return { canvas, skipped };
}

function catalogLine(item: LibraryItem) {
  return `${item.id} | ${item.name} | ${item.category} | ${pageFormat(item.canvas.width, item.canvas.height)} | ${item.description.slice(0, 120)}`;
}

function brandLine(org: Pick<Organization, "name" | "branding">) {
  const b = (org.branding ?? {}) as unknown as Record<string, unknown>;
  const colours = ["primaryColor", "accentColor", "secondaryColor"].map((k) => (typeof b[k] === "string" ? `${k.replace("Color", "")} ${b[k]}` : null)).filter(Boolean);
  return `Organization: ${org.name}${colours.length ? ` · brand colours: ${colours.join(", ")}` : ""}`;
}

// ------------------------------------------------------------------------------------------- entry point
export type StudioStage = "picking" | "designing" | "reading" | "rebuilding" | "finishing";

export interface StudioRunOptions {
  /** aborts the provider calls when the user cancels */
  signal?: AbortSignal;
  /** progress updates for the UI */
  onStage?: (stage: StudioStage) => void;
}

type RunUsage = { inputTokens: number; outputTokens: number; cacheReadTokens: number; cacheWriteTokens: number; costUsd: number; models: string[] };
const emptyUsage = (): RunUsage => ({ inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, costUsd: 0, models: [] });
function addUsage(db: Database, usage: RunUsage, run: { model: string; inputTokens: number; outputTokens: number; cacheReadTokens?: number; cacheWriteTokens?: number }) {
  usage.inputTokens += run.inputTokens;
  usage.outputTokens += run.outputTokens;
  usage.cacheReadTokens += run.cacheReadTokens ?? 0;
  usage.cacheWriteTokens += run.cacheWriteTokens ?? 0;
  usage.costUsd += runCostUsd(db, run.model, run.inputTokens, run.outputTokens, run.cacheReadTokens, run.cacheWriteTokens) ?? 0;
  usage.models.push(run.model);
}

export async function designAssist(
  db: Database,
  input: {
    prompt: string;
    canvas: CanvasDesign;
    history: DesignTurn[];
    org: Pick<Organization, "name" | "branding">;
    library: LibraryItem[];
  },
  opts: StudioRunOptions = {},
): Promise<DesignAssistResult> {
  const usage = emptyUsage();
  let base = input.canvas;
  let templateName: string | null = null;

  // 1 · pick a starting design for a fresh conversation (follow-ups always edit the current design).
  //     The picker is optional: when it is disabled the assistant edits the design already on the page.
  const available = input.library.filter((item) => !item.locked);
  if (input.history.length === 0 && available.length > 0 && agentAvailable(db, STUDIO_AGENTS.picker)) {
    const blank = input.canvas.elements.length === 0;
    opts.onStage?.("picking");
    const pick = await runAgent(db, STUDIO_AGENTS.picker, {
      signal: opts.signal,
      messages: [{
        role: "user",
        content: [
          // the catalog comes first and is marked for prompt caching: it is identical for every request
          { type: "text", text: ["Catalog (id | name | category | page size | description):", ...available.map(catalogLine)].join("\n"), cache: true },
          {
            type: "text",
            text: [
              `Request: ${input.prompt}`,
              `The page currently ${blank ? "is blank — choose a design" : `has a design with ${input.canvas.elements.length} elements`}.`,
            ].join("\n"),
          },
        ],
      }],
    });
    addUsage(db, usage, pick);
    const choice = parseJsonReply<{ templateId?: string | null }>(pick.text);
    const item = choice.templateId ? available.find((i) => i.id === choice.templateId) : undefined;
    if (item) {
      base = structuredClone(item.canvas);
      templateName = item.name;
    }
  }

  // 2 · edit the design
  const messages: ChatTurn[] = [];
  for (const turn of input.history.slice(-8)) {
    messages.push({ role: "user", content: turn.prompt }, { role: "assistant", content: JSON.stringify({ summary: turn.summary }) });
  }
  messages.push({
    role: "user",
    content: [
      brandLine(input.org),
      templateName ? `Starting design: "${templateName}" from the template library.` : "Current design:",
      JSON.stringify(describeCanvas(base)),
      `Request: ${input.prompt}`,
    ].join("\n"),
  });
  opts.onStage?.("designing");
  const run = await runAgent(db, STUDIO_AGENTS.designer, {
    signal: opts.signal,
    messages,
    vars: {
      fonts: FONT_KEYS.join(", "),
      placeholders: DYNAMIC_FIELDS.map((f) => `${f.token} — ${f.label}`).join("\n"),
    },
  });
  addUsage(db, usage, run);

  opts.onStage?.("finishing");
  const reply = parseJsonReply<DesignerReply>(run.text);
  const { canvas, skipped } = applyReply(base, reply);
  const summary = typeof reply.summary === "string" && reply.summary.trim()
    ? reply.summary.trim().slice(0, 600)
    : templateName ? `Started from "${templateName}".` : "Design updated.";
  return { canvas, summary, templateName, skipped, usage };
}

// ============================================================================================ import
export interface ImportResult {
  canvas: CanvasDesign;
  summary: string;
  skipped: number;
  crops: number;
  usage: RunUsage;
}

const MAX_ANALYSIS_EDGE = 1600;
const MAX_CROPS = 12;

/** Page size for an uploaded design: a standard size when the proportions match, otherwise the image's own proportions. */
function pageForImage(width: number, height: number) {
  const ratio = width / height;
  let best: { w: number; h: number; diff: number } | null = null;
  for (const size of PAGE_SIZES) {
    const diff = Math.abs(Math.log(ratio) - Math.log(size.w / size.h));
    if (!best || diff < best.diff) best = { w: size.w, h: size.h, diff };
  }
  if (best && best.diff < 0.06) return { w: best.w, h: best.h };
  const long = 842;
  return ratio >= 1
    ? { w: long, h: Math.max(100, Math.round(long / ratio)) }
    : { w: Math.max(100, Math.round(long * ratio)), h: long };
}

/**
 * Rebuilds an uploaded certificate (PNG/JPEG; PDFs are converted to an image in the browser) as an editable design.
 * Shapes and text are recreated as Studio elements; artwork the model marks as "crop" (logos, seals, signatures)
 * is cut out of the original and placed as images.
 */
export async function importDesign(
  db: Database,
  input: { image: Buffer; note: string; org: Pick<Organization, "name" | "branding"> },
  opts: StudioRunOptions = {},
): Promise<ImportResult> {
  opts.onStage?.("reading");
  let original: Buffer;
  let imgW: number;
  let imgH: number;
  try {
    // apply EXIF orientation once, so crop coordinates match what the model sees
    const { data, info } = await sharp(input.image, { limitInputPixels: 80_000_000 }).rotate().png().toBuffer({ resolveWithObject: true });
    original = data;
    imgW = info.width;
    imgH = info.height;
  } catch {
    throw new AiError("That file could not be read as an image.", "bad_request");
  }
  if (Math.min(imgW, imgH) < 200) throw new AiError("The image is too small to read. Upload one at least 800 pixels wide.", "bad_request");

  const page = pageForImage(imgW, imgH);
  const analysis = await sharp(original).resize({ width: MAX_ANALYSIS_EDGE, height: MAX_ANALYSIS_EDGE, fit: "inside", withoutEnlargement: true })
    .flatten({ background: "#ffffff" }).jpeg({ quality: 88 }).toBuffer();

  opts.onStage?.("rebuilding");
  const run = await runAgent(db, STUDIO_AGENTS.importer, {
    signal: opts.signal,
    messages: [{
      role: "user",
      content: [
        { type: "image", mediaType: "image/jpeg", data: analysis.toString("base64") },
        {
          type: "text",
          text: [
            `Rebuild this certificate on a page of ${page.w} × ${page.h} points (the image is ${imgW} × ${imgH} pixels and covers the whole page).`,
            brandLine(input.org),
            input.note ? `Notes from the user: ${input.note}` : "",
          ].filter(Boolean).join("\n"),
        },
      ],
    }],
    vars: {
      fonts: FONT_KEYS.join(", "),
      placeholders: DYNAMIC_FIELDS.map((f) => `${f.token} — ${f.label}`).join("\n"),
    },
  });

  opts.onStage?.("finishing");
  const reply = parseJsonReply<{ summary?: string; page?: Record<string, unknown>; elements?: Array<Record<string, unknown>> }>(run.text);
  const canvas = blankCanvas(page.w, page.h);
  let skipped = 0;

  if (reply.page && typeof reply.page === "object") {
    const candidate: CanvasDesign = { ...canvas };
    const bg = sanitize({ fill: reply.page.background }).fill;
    if (typeof bg === "string") candidate.background = bg;
    const g = reply.page.backgroundGradient as Record<string, unknown> | null | undefined;
    if (g && typeof g === "object") {
      const from = sanitize({ fill: g.from }).fill;
      const to = sanitize({ fill: g.to }).fill;
      if (typeof from === "string" && typeof to === "string") {
        candidate.backgroundGradient = { type: g.type === "radial" ? "radial" : "linear", from, to, angle: Math.min(360, Math.max(0, Number(g.angle) || 0)) };
      }
    }
    if (canvasSchema.safeParse(candidate).success) Object.assign(canvas, candidate);
  }

  const validElement = (el: CanvasElement) => canvasSchema.safeParse({ ...canvas, elements: [el] }).success;
  const scaleX = imgW / page.w;
  const scaleY = imgH / page.h;
  let crops = 0;

  for (const raw of Array.isArray(reply.elements) ? reply.elements.slice(0, 300) : []) {
    if (!raw || typeof raw !== "object") { skipped += 1; continue; }
    const type = String(raw.type);
    const id = `ai_${crypto.randomBytes(5).toString("hex")}`;
    const box = { x: Number(raw.x), y: Number(raw.y), w: Number(raw.w), h: Number(raw.h) };
    if (![box.x, box.y, box.w, box.h].every(Number.isFinite) || box.w <= 0 || box.h <= 0) { skipped += 1; continue; }

    if (type === "crop" || type === "image") {
      if (crops >= MAX_CROPS) { skipped += 1; continue; }
      const left = Math.min(imgW - 1, Math.max(0, Math.floor(box.x * scaleX)));
      const top = Math.min(imgH - 1, Math.max(0, Math.floor(box.y * scaleY)));
      const width = Math.min(imgW - left, Math.ceil(box.w * scaleX));
      const height = Math.min(imgH - top, Math.ceil(box.h * scaleY));
      if (width < 4 || height < 4) { skipped += 1; continue; }
      try {
        const png = await sharp(original).extract({ left, top, width, height })
          .resize({ width: 900, height: 900, fit: "inside", withoutEnlargement: true }).png({ compressionLevel: 9 }).toBuffer();
        const el = {
          id, type: "image", name: typeof raw.name === "string" ? raw.name.slice(0, 80) : "Imported artwork",
          x: box.x, y: box.y, w: box.w, h: box.h, rotation: 0, opacity: 1,
          src: `data:image/png;base64,${png.toString("base64")}`, fit: "contain", source: "upload",
        } as CanvasElement;
        clampBox(el, canvas);
        if (validElement(el)) { canvas.elements.push(el); crops += 1; } else skipped += 1;
      } catch {
        skipped += 1;
      }
      continue;
    }

    if (!ADDABLE_TYPES.has(type)) { skipped += 1; continue; }
    const el: Record<string, unknown> = { rotation: 0, opacity: 1 };
    for (const [k, v] of Object.entries(raw)) if (EDITABLE.has(k)) el[k] = v;
    Object.assign(el, { id, type, ...box });
    if (type === "text") {
      if (typeof el.text !== "string" || !el.text.trim()) { skipped += 1; continue; }
      el.font ??= "serif";
      el.fontSize ??= 16;
      el.color ??= "#1F2937";
      el.align ??= "center";
    }
    if (type === "line") el.stroke ??= "#1F2937";
    const typed = sanitize(el) as unknown as CanvasElement;
    clampBox(typed, canvas);
    if (validElement(typed)) canvas.elements.push(typed);
    else skipped += 1;
  }

  if (canvas.elements.length === 0) throw new AiError("The assistant could not rebuild this design. Try a clearer, straight-on image of the certificate.", "invalid_output");
  if (!canvasSchema.safeParse(canvas).success) throw new AiError("The rebuilt design was not valid. Try again.", "invalid_output");
  return {
    canvas,
    summary: typeof reply.summary === "string" && reply.summary.trim() ? reply.summary.trim().slice(0, 600) : "Rebuilt the uploaded design.",
    skipped,
    crops,
    usage: (() => { const u = emptyUsage(); addUsage(db, u, run); return u; })(),
  };
}
