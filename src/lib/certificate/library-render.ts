import sharp from "sharp";
import type { CanvasElement } from "@/lib/types";
import { LIBRARY_RENDER_SIZE, MAX_EMOJI_SRC_LENGTH, sanitizeVector, tintVector } from "./library-art";

/**
 * Normalises built-in library artwork before a design is stored.
 * Vector art is re-rendered from its sanitised SVG source (so the stored PNG always matches the vector), and emoji
 * images are size-capped. Anything that does not qualify is treated as an ordinary uploaded image.
 */
export async function normalizeLibraryElements(elements: CanvasElement[]): Promise<string | null> {
  for (const el of elements) {
    if (el.type !== "image" || el.source !== "library") {
      if (el.type === "image") el.source = el.source === "library" ? undefined : el.source;
      delete el.vector;
      delete el.tint;
      delete el.emoji;
      continue;
    }
    if (el.vector) {
      const clean = sanitizeVector(el.vector);
      if (!clean) return `Graphic “${el.name ?? el.id}” contains unsupported SVG markup.`;
      const tint = el.tint && /^#[0-9a-f]{6}$/i.test(el.tint) ? el.tint : "#000000";
      const png = await sharp(Buffer.from(tintVector(clean, tint, LIBRARY_RENDER_SIZE)), { density: 144 })
        .resize(LIBRARY_RENDER_SIZE, LIBRARY_RENDER_SIZE, { fit: "contain", background: { r: 0, g: 0, b: 0, alpha: 0 } })
        .png()
        .toBuffer();
      el.vector = clean;
      el.tint = tint;
      el.src = `data:image/png;base64,${png.toString("base64")}`;
      delete el.emoji;
    } else if (el.emoji && el.src?.startsWith("data:image/png;base64,") && el.src.length <= MAX_EMOJI_SRC_LENGTH) {
      delete el.tint;
    } else {
      el.source = "upload";
      delete el.emoji;
      delete el.tint;
    }
  }
  return null;
}
