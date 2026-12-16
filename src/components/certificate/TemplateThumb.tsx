import type { CanvasDesign } from "@/lib/types";
import type { RenderData } from "@/lib/certificate/layout";
import { DEFAULT_DESIGN } from "@/lib/defaults";
import { cn } from "@/lib/utils";
import { CertificateSvg } from "./CertificateSvg";

/** Frame shape shared by every gallery thumbnail (A4 landscape), so cards line up whatever the page size. */
export const THUMB_RATIO = 842 / 595;

/**
 * A certificate thumbnail scaled to fit inside a fixed landscape frame and centred.
 * Portrait, square and widescreen designs keep their true proportions without changing the card height.
 */
export function TemplateThumb({ canvas, data, className, frameClassName, render = true }: {
  canvas: CanvasDesign;
  data: RenderData;
  /** classes for the outer frame (background, padding, radius) */
  className?: string;
  /** classes for the page itself (shadow, ring) */
  frameClassName?: string;
  /** false renders only the sized frame (used for lazy loading) */
  render?: boolean;
}) {
  const ratio = canvas.width / canvas.height;
  // wider than the frame → constrain by width; taller → constrain by height
  const page = ratio >= THUMB_RATIO ? { width: "100%", aspectRatio: `${canvas.width} / ${canvas.height}` } : { height: "100%", aspectRatio: `${canvas.width} / ${canvas.height}` };
  return (
    <div className={cn("flex w-full items-center justify-center", className)} style={{ aspectRatio: `${THUMB_RATIO}` }}>
      <div className={cn("max-h-full max-w-full overflow-hidden", frameClassName)} style={page}>
        {render && <CertificateSvg design={{ ...DEFAULT_DESIGN, canvas }} data={data} />}
      </div>
    </div>
  );
}
