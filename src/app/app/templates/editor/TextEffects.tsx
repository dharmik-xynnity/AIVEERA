"use client";

import { useTr } from "#tr";
import { ArrowDown, ArrowDownLeft, ArrowDownRight, ArrowLeft, ArrowRight, ArrowUp, ArrowUpLeft, ArrowUpRight, Ban, Spline, Wand2 } from "lucide-react";
import { FONTS } from "@/lib/certificate/fonts";
import type { CanvasElement } from "@/lib/types";
import { cn } from "@/lib/utils";
import { ColorPicker, Popover, Slider, ToolBtn } from "./controls";

type Patch = (p: Partial<CanvasElement>, key?: string) => void;
type ColorProps = { docColors: string[]; brandColors: string[] };

const OFF: Partial<CanvasElement> = { shadowColor: null };

/** Shadow presets: blur / distance / direction / opacity. */
const SHADOW_PRESETS: { key: string; label: string; p: Partial<CanvasElement> }[] = [
  { key: "none", label: "None", p: OFF },
  { key: "soft", label: "Soft", p: { shadowColor: "#0f172a", shadowBlur: 8, shadowDistance: 3, shadowAngle: 90, shadowOpacity: 0.35 } },
  { key: "drop", label: "Drop", p: { shadowColor: "#0f172a", shadowBlur: 3, shadowDistance: 4, shadowAngle: 45, shadowOpacity: 0.5 } },
  { key: "lifted", label: "Lifted", p: { shadowColor: "#0f172a", shadowBlur: 14, shadowDistance: 8, shadowAngle: 90, shadowOpacity: 0.3 } },
  { key: "hard", label: "Hard", p: { shadowColor: "#b8860b", shadowBlur: 0, shadowDistance: 3, shadowAngle: 45, shadowOpacity: 1 } },
  { key: "glow", label: "Glow", p: { shadowColor: "#f59e0b", shadowBlur: 16, shadowDistance: 0, shadowAngle: 0, shadowOpacity: 0.85 } },
];

/** 8-way direction pad, in degrees (0 = right, 90 = down). */
const DIRECTIONS: { deg: number; icon: typeof ArrowUp; label: string }[] = [
  { deg: 225, icon: ArrowUpLeft, label: "Up-left" }, { deg: 270, icon: ArrowUp, label: "Up" }, { deg: 315, icon: ArrowUpRight, label: "Up-right" },
  { deg: 180, icon: ArrowLeft, label: "Left" }, { deg: -1, icon: Ban, label: "" }, { deg: 0, icon: ArrowRight, label: "Right" },
  { deg: 135, icon: ArrowDownLeft, label: "Down-left" }, { deg: 90, icon: ArrowDown, label: "Down" }, { deg: 45, icon: ArrowDownRight, label: "Down-right" },
];

/** CSS preview of a shadow configuration (same geometry as the renderer). */
export function cssShadow(p: Partial<CanvasElement>, scale = 1) {
  if (!p.shadowColor) return "none";
  const a = ((p.shadowAngle ?? 45) * Math.PI) / 180;
  const d = (p.shadowDistance ?? 4) * scale;
  const alpha = Math.round((p.shadowOpacity ?? 0.45) * 255).toString(16).padStart(2, "0");
  return `${(Math.cos(a) * d).toFixed(1)}px ${(Math.sin(a) * d).toFixed(1)}px ${((p.shadowBlur ?? 4) * scale).toFixed(1)}px ${p.shadowColor}${alpha}`;
}

const presetMatches = (el: CanvasElement, p: Partial<CanvasElement>) =>
  p.shadowColor === null ? !el.shadowColor : Boolean(el.shadowColor) && (Object.keys(p) as (keyof CanvasElement)[]).every((k) => k === "shadowColor" || el[k] === p[k]);

export function ShadowControl({ el, patch, colorProps }: { el: CanvasElement; patch: Patch; colorProps: ColorProps }) {
  const tr = useTr();
  const on = Boolean(el.shadowColor);
  const angle = Math.round(el.shadowAngle ?? 45);
  return (
    <Popover title={tr("Text shadow")} width={300} trigger={() => (
      <ToolBtn title={tr("Text shadow")} active={on}><Wand2 className="h-4 w-4" /><span className="hidden text-xs xl:inline">{tr("Shadow")}</span></ToolBtn>
    )}>
      <div className="space-y-4">
        <div className="grid grid-cols-3 gap-1.5">
          {SHADOW_PRESETS.map((s) => (
            <button key={s.key} type="button" onClick={() => patch(s.key === "none" ? OFF : s.p)}
              className={cn("flex flex-col items-center gap-1 rounded-lg border px-1 py-2 transition hover:border-brand-300", presetMatches(el, s.p) ? "border-brand-500 bg-brand-50/60 ring-1 ring-brand-500/30" : "border-slate-200")}>
              <span className="text-2xl leading-none font-bold text-slate-800" style={{ fontFamily: FONTS.playfair.css, textShadow: cssShadow(s.p, 0.6) }}>{tr("Aa")}</span>
              <span className="text-[11px] text-slate-600">{tr(s.label)}</span>
            </button>
          ))}
        </div>

        {on && (
          <>
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-slate-600">{tr("Shadow color")}</span>
              <ColorPicker title={tr("Shadow color")} value={el.shadowColor} onChange={(c) => c && patch({ shadowColor: c }, "shc")} {...colorProps} />
            </div>
            <Slider label={tr("Blur")} value={el.shadowBlur ?? 4} min={0} max={40} step={0.5} onChange={(v) => patch({ shadowBlur: v }, "shb")} />
            <Slider label={tr("Distance")} value={el.shadowDistance ?? 4} min={0} max={40} step={0.5} onChange={(v) => patch({ shadowDistance: v }, "shd")} />
            <Slider label={tr("Opacity")} value={el.shadowOpacity ?? 0.45} min={0.05} max={1} step={0.05} format={(v) => `${Math.round(v * 100)}%`} onChange={(v) => patch({ shadowOpacity: v }, "sho")} />
            <div>
              <p className="mb-1.5 text-xs font-medium text-slate-600">{tr("Direction")}</p>
              <div className="flex items-center gap-3">
                <div className="grid grid-cols-3 gap-1" role="group" aria-label={tr("Shadow direction")}>
                  {DIRECTIONS.map((d) =>
                    d.deg < 0 ? (
                      <span key="c" className="flex h-8 w-8 items-center justify-center rounded-md bg-slate-50 text-[10px] font-semibold text-slate-400">{angle}°</span>
                    ) : (
                      <button key={d.deg} type="button" title={tr(d.label)} aria-label={tr("Shadow {0}", d.label.toLowerCase())} onClick={() => patch({ shadowAngle: d.deg, shadowDistance: el.shadowDistance || 4 }, "sha")}
                        className={cn("flex h-8 w-8 items-center justify-center rounded-md border transition", angle === d.deg ? "border-brand-500 bg-brand-50 text-brand-700" : "border-slate-200 text-slate-500 hover:bg-slate-50")}>
                        <d.icon className="h-4 w-4" />
                      </button>
                    ),
                  )}
                </div>
                <div className="flex-1">
                  <Slider label={tr("Angle")} value={angle} min={0} max={359} step={1} format={(v) => `${v}°`} onChange={(v) => patch({ shadowAngle: v }, "sha")} />
                </div>
              </div>
            </div>
          </>
        )}
      </div>
    </Popover>
  );
}

const BEND_PRESETS = [
  { label: "None", v: 0 },
  { label: "Gentle arch", v: 15 },
  { label: "Arch", v: 35 },
  { label: "Gentle smile", v: -15 },
  { label: "Smile", v: -35 },
  { label: "Circle", v: 100 },
];

function BendPreview({ v }: { v: number }) {
  if (!v) return <svg viewBox="0 0 60 24" className="h-6 w-14"><path d="M4 16 H56" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" fill="none" /></svg>;
  if (Math.abs(v) >= 100) return <svg viewBox="0 0 60 24" className="h-6 w-14"><circle cx="30" cy="12" r="9" stroke="currentColor" strokeWidth="2.5" fill="none" /></svg>;
  const k = (v / 100) * 30;
  return <svg viewBox="0 0 60 24" className="h-6 w-14"><path d={`M4 ${12 + k / 2} Q30 ${12 - k} 56 ${12 + k / 2}`} stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" fill="none" /></svg>;
}

export function BendControl({ el, patch }: { el: CanvasElement; patch: Patch }) {
  const tr = useTr();
  const curve = el.curve ?? 0;
  return (
    <Popover title={tr("Bend text")} width={280} trigger={() => (
      <ToolBtn title={tr("Bend / curve text")} active={curve !== 0}><Spline className="h-4 w-4" /><span className="hidden text-xs xl:inline">{tr("Bend")}</span></ToolBtn>
    )}>
      <div className="space-y-4">
        <div className="grid grid-cols-3 gap-1.5">
          {BEND_PRESETS.map((b) => (
            <button key={b.label} type="button" onClick={() => patch({ curve: b.v })}
              className={cn("flex flex-col items-center gap-1 rounded-lg border px-1 py-2 transition hover:border-brand-300", curve === b.v ? "border-brand-500 bg-brand-50/60 text-brand-700 ring-1 ring-brand-500/30" : "border-slate-200 text-slate-600")}>
              <BendPreview v={b.v} />
              <span className="text-[11px]">{tr(b.label)}</span>
            </button>
          ))}
        </div>
        <Slider label={tr("Curve")} value={curve} min={-100} max={100} step={1} format={(v) => (v > 0 ? `+${v}` : `${v}`)} onChange={(v) => patch({ curve: Math.abs(v) < 2 ? 0 : v }, "curve")} />
        <p className="text-[11px] leading-relaxed text-slate-500">{tr("Positive values arch the text upward, negative values curve it downward. Curved text is set on a single line.")}</p>
      </div>
    </Popover>
  );
}
