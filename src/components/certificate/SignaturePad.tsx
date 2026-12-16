"use client";

import { useTr } from "#tr";
import { useCallback, useEffect, useRef, useState } from "react";
import { Eraser, PenLine, Upload } from "lucide-react";
import { cn } from "@/lib/utils";

const MAX_UPLOAD = 300_000;
const W = 600;
const H = 200;

/** Shrinks an uploaded image to the pad size and returns it as a PNG data URL. */
function normalize(src: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const img = new window.Image();
    img.onload = () => {
      const scale = Math.min(1, W / img.naturalWidth, H / img.naturalHeight);
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
      canvas.getContext("2d")!.drawImage(img, 0, 0, canvas.width, canvas.height);
      resolve(canvas.toDataURL("image/png"));
    };
    img.onerror = () => reject(new Error("Could not read file"));
    img.src = src;
  });
}

/**
 * Captures a signature (AV-77): drawn with the mouse, a finger or a pen, or uploaded as an image. The result is a PNG
 * data URL in a hidden input named `name` (empty when nothing is captured).
 */
export function SignaturePad({ name = "signature", initial = null, saved = null, onChange, className }: {
  name?: string;
  /** image shown at first (for example the signatory's current signature) */
  initial?: string | null;
  /** a saved signature the person can reuse with one click */
  saved?: string | null;
  onChange?: (value: string | null) => void;
  className?: string;
}) {
  const tr = useTr();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false);
  const last = useRef<{ x: number; y: number } | null>(null);
  const [value, setValue] = useState<string | null>(initial);
  const [image, setImage] = useState<string | null>(initial);
  const [error, setError] = useState<string | null>(null);

  const set = useCallback((v: string | null) => {
    setValue(v);
    onChange?.(v);
  }, [onChange]);

  // draws a given image (initial, saved or uploaded) on the pad
  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    ctx.clearRect(0, 0, W, H);
    if (!image) return;
    const img = new window.Image();
    img.onload = () => {
      const scale = Math.min(W / img.naturalWidth, H / img.naturalHeight, 1);
      const w = img.naturalWidth * scale;
      const h = img.naturalHeight * scale;
      ctx.drawImage(img, (W - w) / 2, (H - h) / 2, w, h);
    };
    img.src = image;
  }, [image]);

  const point = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    return { x: ((e.clientX - rect.left) / rect.width) * W, y: ((e.clientY - rect.top) / rect.height) * H };
  };

  const down = (e: React.PointerEvent<HTMLCanvasElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    drawing.current = true;
    last.current = point(e);
    setError(null);
  };
  const move = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawing.current || !last.current) return;
    const ctx = e.currentTarget.getContext("2d")!;
    const p = point(e);
    ctx.strokeStyle = "#0f172a";
    ctx.lineWidth = e.pointerType === "pen" ? 1.5 + (e.pressure || 0.5) * 2.5 : 2.6;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.beginPath();
    ctx.moveTo(last.current.x, last.current.y);
    ctx.lineTo(p.x, p.y);
    ctx.stroke();
    last.current = p;
  };
  const up = () => {
    if (!drawing.current) return;
    drawing.current = false;
    last.current = null;
    set(canvasRef.current!.toDataURL("image/png"));
  };

  const clear = () => {
    setImage(null);
    canvasRef.current?.getContext("2d")?.clearRect(0, 0, W, H);
    set(null);
  };

  const upload = async (file: File | undefined) => {
    if (!file) return;
    setError(null);
    if (!/image\/(png|jpe?g)/.test(file.type)) return setError(tr("Use a PNG or JPEG image."));
    if (file.size > 2_000_000) return setError(tr("The image must be under 2 MB."));
    const raw = await new Promise<string>((resolve) => {
      const r = new FileReader();
      r.onload = () => resolve(String(r.result));
      r.readAsDataURL(file);
    });
    try {
      const png = await normalize(raw);
      if (png.length > MAX_UPLOAD) return setError(tr("The signature image is too large (max 300 KB)."));
      setImage(png);
      set(png);
    } catch (e) {
      setError(tr.message((e as Error).message));
    }
  };

  return (
    <div className={cn("space-y-2", className)}>
      <input type="hidden" name={name} value={value ?? ""} />
      <div className="relative overflow-hidden rounded-xl border border-dashed border-slate-300 bg-white">
        <canvas
          ref={canvasRef}
          width={W}
          height={H}
          aria-label={tr("Draw your signature here")}
          className="block aspect-[3/1] w-full cursor-crosshair touch-none"
          onPointerDown={down}
          onPointerMove={move}
          onPointerUp={up}
          onPointerLeave={up}
        />
        <div className="pointer-events-none absolute inset-x-6 bottom-8 border-b border-slate-300" />
        {!value && (
          <p className="pointer-events-none absolute inset-0 flex items-center justify-center gap-1.5 text-sm text-slate-400">
            <PenLine className="h-4 w-4" />{tr("Draw your signature here")}
          </p>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className="btn-secondary btn-sm" onClick={clear}><Eraser className="h-4 w-4" />{" "}{tr("Clear")}</button>
        <label className="btn-secondary btn-sm cursor-pointer">
          <Upload className="h-4 w-4" />{" "}{tr("Upload image")}
          <input type="file" accept="image/png,image/jpeg" className="hidden" onChange={(e) => { void upload(e.target.files?.[0]); e.target.value = ""; }} />
        </label>
        {saved && saved !== value && (
          <button type="button" className="btn-secondary btn-sm" onClick={() => { setImage(saved); set(saved); }}>{tr("Use my saved signature")}</button>
        )}
      </div>
      {error && <p className="text-sm text-red-600">{error}</p>}
    </div>
  );
}
