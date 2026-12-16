"use client";

/**
 * Turns an uploaded certificate into an image the design importer can read.
 * PDFs are rendered (first page) in the browser with pdf.js, so the server and every AI provider only ever receive images.
 */

export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
export const ACCEPTED_TYPES = ["image/png", "image/jpeg", "image/webp", "application/pdf"];
const MAX_EDGE = 2400;

export interface PreparedUpload {
  dataUrl: string;
  width: number;
  height: number;
  pages: number;
}

function canvasToDataUrl(canvas: HTMLCanvasElement) {
  // JPEG keeps the request small; certificates have no transparency worth keeping
  return canvas.toDataURL("image/jpeg", 0.92);
}

async function fromPdf(file: File): Promise<PreparedUpload> {
  const pdfjs = await import("pdfjs-dist");
  pdfjs.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/build/pdf.worker.min.mjs", import.meta.url).toString();
  const task = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) });
  const doc = await task.promise;
  try {
    const page = await doc.getPage(1);
    const base = page.getViewport({ scale: 1 });
    const scale = MAX_EDGE / Math.max(base.width, base.height);
    const viewport = page.getViewport({ scale });
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(viewport.width);
    canvas.height = Math.round(viewport.height);
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Your browser could not render the PDF.");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvas, canvasContext: ctx, viewport }).promise;
    return { dataUrl: canvasToDataUrl(canvas), width: canvas.width, height: canvas.height, pages: doc.numPages };
  } finally {
    void task.destroy();
  }
}

async function fromImage(file: File): Promise<PreparedUpload> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("That image could not be opened."));
      el.src = url;
    });
    const scale = Math.min(1, MAX_EDGE / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(img.naturalWidth * scale);
    canvas.height = Math.round(img.naturalHeight * scale);
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Your browser could not read the image.");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return { dataUrl: canvasToDataUrl(canvas), width: canvas.width, height: canvas.height, pages: 1 };
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function prepareUpload(file: File): Promise<PreparedUpload> {
  if (!ACCEPTED_TYPES.includes(file.type)) throw new Error("Upload a PNG, JPG, WebP or PDF file.");
  if (file.size > MAX_UPLOAD_BYTES) throw new Error("The file is too large (max 10 MB).");
  const prepared = file.type === "application/pdf" ? await fromPdf(file) : await fromImage(file);
  if (Math.min(prepared.width, prepared.height) < 400) throw new Error("The image is too small to read. Upload one at least 800 pixels wide.");
  return prepared;
}
