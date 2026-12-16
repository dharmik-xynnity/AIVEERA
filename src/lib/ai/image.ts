import sharp from "sharp";
import { AiError, type ContentPart } from "./providers";

const DATA_URL = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/=]+)$/;

/** Decodes an uploaded image (data URL), applies EXIF rotation and returns a model-ready JPEG part (long side ≤ 1600 px). */
export async function imagePartFromDataUrl(dataUrl: string, maxBytes = 12_000_000): Promise<{ part: ContentPart; width: number; height: number }> {
  const m = DATA_URL.exec(dataUrl);
  if (!m) throw new AiError("Upload a PNG, JPG, WebP or PDF file.", "bad_request");
  const input = Buffer.from(m[2], "base64");
  if (input.length > maxBytes) throw new AiError("The file is too large (max 10 MB).", "bad_request");
  try {
    const { data, info } = await sharp(input, { limitInputPixels: 80_000_000 }).rotate()
      .resize({ width: 1600, height: 1600, fit: "inside", withoutEnlargement: true })
      .flatten({ background: "#ffffff" }).jpeg({ quality: 88 }).toBuffer({ resolveWithObject: true });
    if (Math.min(info.width, info.height) < 200) throw new AiError("The image is too small to read.", "bad_request");
    return { part: { type: "image", mediaType: "image/jpeg", data: data.toString("base64") }, width: info.width, height: info.height };
  } catch (error) {
    if (error instanceof AiError) throw error;
    throw new AiError("That file could not be read as an image.", "bad_request");
  }
}
