"use client";

import { useTr } from "#tr";
import { useState } from "react";
import {
  ArrowDown, ArrowDownRight, ArrowRight, ArrowUpRight, Ban, Check, Lock, RectangleHorizontal, RectangleVertical, Upload,
} from "lucide-react";
import { textHeight } from "@/lib/certificate/canvas-utils";
import { rasterizeVector } from "@/lib/certificate/library-art";
import type { BackgroundGradient, BackgroundPattern, CanvasDesign, CanvasElement, PatternKind } from "@/lib/types";
import { cn } from "@/lib/utils";
import { ColorPicker, NumberField, Slider } from "./controls";

export interface PageGuides { margins: boolean; margin: number; center: boolean; grid: boolean; gridSize: number }
export const DEFAULT_GUIDES: PageGuides = { margins: false, margin: 36, center: false, grid: false, gridSize: 24 };

type ColorProps = { docColors: string[]; brandColors: string[] };

const tile = "rounded-lg border border-slate-200 bg-white transition hover:border-brand-300 hover:shadow-sm";
const sectionTitle = "mb-2 text-[11px] font-semibold tracking-wider text-slate-500 uppercase";

/** Page sizes in points, stored long side × short side; applied in the current orientation. */
const SIZES = [
  { key: "a4", label: "A4", long: 842, short: 595, note: "297 × 210 mm" },
  { key: "letter", label: "US Letter", long: 792, short: 612, note: "11 × 8.5 in" },
  { key: "a5", label: "A5", long: 595, short: 420, note: "210 × 148 mm" },
  { key: "a3", label: "A3", long: 1191, short: 842, note: "420 × 297 mm" },
  { key: "legal", label: "US Legal", long: 1008, short: 612, note: "14 × 8.5 in" },
  { key: "wide", label: "Widescreen 16:9", long: 960, short: 540, note: "Screens & email" },
  { key: "card", label: "Award card", long: 432, short: 288, note: "6 × 4 in" },
  { key: "square", label: "Square badge", long: 700, short: 700, note: "Social & badges" },
];

const SOLIDS = ["#ffffff", "#fffdf7", "#fbf6ea", "#fdf2f4", "#f0fdf4", "#ecfeff", "#eef2ff", "#f8fafc", "#f1f5f9", "#0f172a", "#111827", "#1e3a8a", "#064e3b", "#4c1d95", "#7f1d1d", "#1f2937"];

const GRADIENTS: { label: string; g: BackgroundGradient }[] = [
  { label: "Parchment", g: { type: "radial", from: "#fffdf5", to: "#efe2c4", angle: 90 } },
  { label: "Ivory", g: { type: "linear", from: "#ffffff", to: "#f5efe0", angle: 90 } },
  { label: "Sky", g: { type: "linear", from: "#eff6ff", to: "#dbeafe", angle: 135 } },
  { label: "Mint", g: { type: "linear", from: "#f0fdf4", to: "#ccfbf1", angle: 135 } },
  { label: "Blush", g: { type: "linear", from: "#fff1f2", via: "#fdf4ff", to: "#ede9fe", angle: 120 } },
  { label: "Sunrise", g: { type: "linear", from: "#fff7ed", via: "#fef3c7", to: "#fde68a", angle: 90 } },
  { label: "Royal navy", g: { type: "linear", from: "#0b1d4f", to: "#1e3a8a", angle: 135 } },
  { label: "Midnight", g: { type: "radial", from: "#1e293b", to: "#020617", angle: 90 } },
  { label: "Emerald", g: { type: "linear", from: "#064e3b", to: "#047857", angle: 135 } },
  { label: "Plum", g: { type: "linear", from: "#3b0764", to: "#6d28d9", angle: 135 } },
  { label: "Gold leaf", g: { type: "linear", from: "#fef3c7", via: "#fde68a", to: "#d4a017", angle: 45 } },
  { label: "Silver", g: { type: "linear", from: "#f8fafc", via: "#e2e8f0", to: "#cbd5e1", angle: 45 } },
];

const PATTERNS: { kind: PatternKind; label: string }[] = [
  { kind: "dots", label: "Dots" }, { kind: "grid", label: "Grid" }, { kind: "lines", label: "Lines" },
  { kind: "diagonal", label: "Diagonal" }, { kind: "crosshatch", label: "Crosshatch" }, { kind: "rings", label: "Rings" },
];

/** Complete page looks: background + optional gradient + optional pattern. */
const STYLES: { label: string; bg: string; g?: BackgroundGradient; p?: BackgroundPattern }[] = [
  { label: "Classic parchment", bg: "#fbf6ea", g: { type: "radial", from: "#fffdf5", to: "#efe2c4", angle: 90 }, p: { kind: "rings", color: "#b8860b", size: 26, opacity: 0.06 } },
  { label: "Clean white", bg: "#ffffff" },
  { label: "Blueprint", bg: "#eff6ff", p: { kind: "grid", color: "#1d4ed8", size: 22, opacity: 0.12 } },
  { label: "Security weave", bg: "#f8fafc", g: { type: "linear", from: "#f8fafc", to: "#eef2ff", angle: 90 }, p: { kind: "crosshatch", color: "#1e3a8a", size: 10, opacity: 0.07 } },
  { label: "Royal night", bg: "#0b1d4f", g: { type: "linear", from: "#0b1d4f", to: "#1e3a8a", angle: 135 }, p: { kind: "dots", color: "#ffffff", size: 20, opacity: 0.08 } },
  { label: "Fresh mint", bg: "#f0fdf4", g: { type: "linear", from: "#f0fdf4", to: "#ccfbf1", angle: 135 }, p: { kind: "diagonal", color: "#0f766e", size: 14, opacity: 0.06 } },
  { label: "Golden glow", bg: "#fffbeb", g: { type: "radial", from: "#fffdf5", via: "#fef3c7", to: "#fcd34d", angle: 90 } },
  { label: "Notebook", bg: "#ffffff", p: { kind: "lines", color: "#0ea5e9", size: 20, opacity: 0.18 } },
];

/** CSS preview for gradients and patterns (the certificate itself is rendered by the shared layout engine). */
function cssGradient(g: BackgroundGradient) {
  const stops = [g.from, g.via, g.to].filter(Boolean).join(", ");
  return g.type === "radial" ? `radial-gradient(ellipse at center, ${stops})` : `linear-gradient(${(g.angle ?? 90) + 90}deg, ${stops})`;
}
function cssPattern(kind: PatternKind, color: string, size = 8) {
  const c = color;
  switch (kind) {
    case "dots": return { backgroundImage: `radial-gradient(${c} 1.2px, transparent 1.4px)`, backgroundSize: `${size}px ${size}px` };
    case "grid": return { backgroundImage: `linear-gradient(${c} 1px, transparent 1px), linear-gradient(90deg, ${c} 1px, transparent 1px)`, backgroundSize: `${size}px ${size}px` };
    case "lines": return { backgroundImage: `linear-gradient(${c} 1px, transparent 1px)`, backgroundSize: `${size}px ${size}px` };
    case "diagonal": return { backgroundImage: `repeating-linear-gradient(45deg, ${c} 0 1px, transparent 1px ${size}px)` };
    case "crosshatch": return { backgroundImage: `repeating-linear-gradient(45deg, ${c} 0 1px, transparent 1px ${size}px), repeating-linear-gradient(-45deg, ${c} 0 1px, transparent 1px ${size}px)` };
    case "rings": return { backgroundImage: `repeating-radial-gradient(circle at center, transparent 0 ${size - 1}px, ${c} ${size - 1}px ${size}px)` };
  }
}

const COLOR_KEYS = ["fill", "stroke", "color", "fg", "bg", "shadowColor", "tint"] as const;

export function PagePanel({ canvas, commit, colorProps, advanced, onUploadBackground, guides, setGuides, flash }: {
  canvas: CanvasDesign;
  commit: (next: CanvasDesign, key?: string) => void;
  colorProps: ColorProps;
  advanced: boolean;
  onUploadBackground: (f: File | undefined) => void;
  guides: PageGuides;
  setGuides: (g: PageGuides) => void;
  flash: (ok: boolean, text: string) => void;
}) {
  const tr = useTr();
  const [mode, setMode] = useState<"solid" | "gradient">(canvas.backgroundGradient ? "gradient" : "solid");
  const [customW, setCustomW] = useState(canvas.width);
  const [customH, setCustomH] = useState(canvas.height);
  const landscape = canvas.width >= canvas.height;
  const g = canvas.backgroundGradient ?? null;
  const p = canvas.backgroundPattern ?? null;

  // ---------------- page size ----------------
  const resize = (w: number, h: number) => {
    w = Math.round(Math.max(100, Math.min(3000, w)));
    h = Math.round(Math.max(100, Math.min(3000, h)));
    const W0 = canvas.width;
    const H0 = canvas.height;
    const sx = w / W0;
    const sy = h / H0;
    setCustomW(w);
    setCustomH(h);
    const elements = canvas.elements.map((e) => {
      const n = { ...e };
      // page-spanning elements (frames, bands, rules) keep their margins and stretch/shrink with the page
      const spanX = e.w >= W0 * 0.8 && !e.rotation;
      const spanY = e.h >= H0 * 0.8 && !e.rotation;
      if (spanX) { n.w = Math.max(10, e.w + (w - W0)); n.x = e.x * Math.min(1, sx); }
      if (spanY) { n.h = Math.max(4, e.h + (h - H0)); n.y = e.y * Math.min(1, sy); }
      // anything else that no longer fits is scaled down (text just narrows and re-wraps)
      const maxW = w - 32;
      const maxH = h - 32;
      if (!spanX && n.w > maxW) {
        const k = maxW / n.w;
        n.w = maxW;
        if (n.type !== "text" && n.type !== "line") n.h *= k;
      }
      if (!spanY && n.type !== "text" && n.h > maxH) {
        const k = maxH / n.h;
        n.h = maxH;
        n.w *= k;
      }
      if (n.type === "text") n.h = textHeight(n);
      if (!spanX) n.x = (e.x + e.w / 2) * sx - n.w / 2;
      if (!spanY) n.y = (e.y + e.h / 2) * sy - n.h / 2;
      // keep everything on the page
      n.x = Math.max(0, Math.min(n.x, w - n.w));
      n.y = Math.max(0, Math.min(n.y, h - n.h));
      return n;
    });
    commit({ ...canvas, width: w, height: h, elements });
  };
  const orient = (wantLandscape: boolean) => {
    if (wantLandscape === landscape || canvas.width === canvas.height) return;
    resize(canvas.height, canvas.width);
  };

  // ---------------- backgrounds ----------------
  const setGradient = (next: BackgroundGradient | null, key?: string) => commit({ ...canvas, backgroundGradient: next, background: next ? next.from : canvas.background }, key);
  const patchGradient = (patch: Partial<BackgroundGradient>, key: string) => setGradient({ ...(g ?? GRADIENTS[0].g), ...patch }, key);
  const setPattern = (next: BackgroundPattern | null, key?: string) => commit({ ...canvas, backgroundPattern: next }, key);
  const patchPattern = (patch: Partial<BackgroundPattern>, key: string) => p && setPattern({ ...p, ...patch }, key);

  // ---------------- theme colours ----------------
  const replaceColor = async (from: string, to: string) => {
    const f = from.toLowerCase();
    const same = (v: string | null | undefined) => Boolean(v) && v!.toLowerCase() === f;
    const elements: CanvasElement[] = [];
    for (const e of canvas.elements) {
      const n: CanvasElement = { ...e };
      for (const k of COLOR_KEYS) if (same(n[k] as string | null | undefined)) (n as unknown as Record<string, unknown>)[k] = to;
      // recolour built-in vector artwork so its rendered image follows the new tint
      if (e.source === "library" && e.vector && same(e.tint)) {
        try { n.src = await rasterizeVector(e.vector, to); } catch { /* keep the old image */ }
      }
      elements.push(n);
    }
    const gg = canvas.backgroundGradient;
    commit({
      ...canvas,
      background: same(canvas.background) ? to : canvas.background,
      backgroundGradient: gg ? { ...gg, from: same(gg.from) ? to : gg.from, to: same(gg.to) ? to : gg.to, via: same(gg.via) ? to : gg.via } : gg,
      backgroundPattern: p && same(p.color) ? { ...p, color: to } : p,
      elements,
    });
    flash(true, `Replaced ${from} with ${to} across the design`);
  };

  return (
    <div className="space-y-6">
      {/* ===================== size & orientation ===================== */}
      <section>
        <p className={sectionTitle}>{tr("Size & orientation")}</p>
        <div className="mb-3 grid grid-cols-2 gap-1 rounded-lg bg-slate-100 p-1" role="group" aria-label={tr("Orientation")}>
          {[
            { l: true, label: tr("Landscape"), icon: RectangleHorizontal },
            { l: false, label: tr("Portrait"), icon: RectangleVertical },
          ].map((o) => (
            <button key={o.label} onClick={() => orient(o.l)} disabled={canvas.width === canvas.height}
              className={cn("flex items-center justify-center gap-1.5 rounded-md py-1.5 text-xs font-medium transition disabled:opacity-50", landscape === o.l && canvas.width !== canvas.height ? "bg-white text-slate-900 shadow-sm" : "text-slate-500 hover:text-slate-800")}>
              <o.icon className="h-4 w-4" />{tr(o.label)}
            </button>
          ))}
        </div>
        <div className="grid grid-cols-2 gap-1.5">
          {SIZES.map((s) => {
            const w = landscape ? s.long : s.short;
            const h = landscape ? s.short : s.long;
            const active = canvas.width === w && canvas.height === h;
            return (
              <button key={s.key} onClick={() => resize(w, h)} title={tr("{0} × {1} pt", w, h)}
                className={cn("flex items-center gap-2 rounded-lg border px-2 py-1.5 text-left", active ? "border-brand-400 bg-brand-50" : "border-slate-200 hover:border-brand-300")}>
                <span className="flex h-7 w-7 shrink-0 items-center justify-center">
                  <span className={cn("block border-[1.5px]", active ? "border-brand-600 bg-white" : "border-slate-400")} style={{ width: (w / Math.max(w, h)) * 24, height: (h / Math.max(w, h)) * 24 }} />
                </span>
                <span className="min-w-0">
                  <span className={cn("block truncate text-xs font-medium", active ? "text-brand-800" : "text-slate-700")}>{tr(s.label)}</span>
                  <span className="block truncate text-[10px] text-slate-400">{tr(s.note)}</span>
                </span>
              </button>
            );
          })}
        </div>
        <div className="mt-3 flex items-end gap-2">
          <label className="flex-1"><span className="mb-1 block text-[11px] font-medium text-slate-500">{tr("Width (pt)")}</span><NumberField value={customW} min={100} max={3000} onChange={setCustomW} /></label>
          <label className="flex-1"><span className="mb-1 block text-[11px] font-medium text-slate-500">{tr("Height (pt)")}</span><NumberField value={customH} min={100} max={3000} onChange={setCustomH} /></label>
          <button className="btn-secondary btn-sm h-[34px]" disabled={customW === canvas.width && customH === canvas.height} onClick={() => resize(customW, customH)}>{tr("Apply")}</button>
        </div>
        <p className="mt-1.5 text-[11px] text-slate-500">
          {tr("{0} × {1} pt · {2} × {3} mm. Elements are repositioned, and frames stretch to the new page.", canvas.width, canvas.height, Math.round(canvas.width * 0.3528), Math.round(canvas.height * 0.3528))}
        </p>
      </section>

      {/* ===================== page styles ===================== */}
      <section>
        <p className={sectionTitle}>{tr("Page styles")}</p>
        <div className="grid grid-cols-4 gap-2">
          {STYLES.map((s) => (
            <button key={s.label} title={tr(s.label)} aria-label={tr("Apply {0} page style", tr(s.label))}
              onClick={() => { setMode(s.g ? "gradient" : "solid"); commit({ ...canvas, background: s.bg, backgroundGradient: s.g ?? null, backgroundPattern: s.p ?? null }); }}
              className="group text-center">
              <span className="relative block aspect-[1.41] overflow-hidden rounded-md ring-1 ring-slate-900/10 transition group-hover:ring-2 group-hover:ring-brand-400" style={{ background: s.g ? cssGradient(s.g) : s.bg }}>
                {s.p && <span className="absolute inset-0" style={{ ...cssPattern(s.p.kind, s.p.color, Math.max(4, s.p.size / 4)), opacity: Math.min(1, s.p.opacity * 2.5) }} />}
              </span>
              <span className="mt-1 block truncate text-[10px] text-slate-500 group-hover:text-slate-800">{tr(s.label)}</span>
            </button>
          ))}
        </div>
      </section>

      {/* ===================== background ===================== */}
      <section>
        <div className="mb-2 flex items-center justify-between">
          <p className="text-[11px] font-semibold tracking-wider text-slate-500 uppercase">{tr("Background")}</p>
          <div className="flex rounded-md bg-slate-100 p-0.5 text-[11px] font-medium" role="group" aria-label={tr("Background type")}>
            {(["solid", "gradient"] as const).map((m) => (
              <button key={m} onClick={() => { setMode(m); if (m === "solid" && g) setGradient(null); if (m === "gradient" && !g) setGradient(GRADIENTS[0].g); }}
                className={cn("rounded px-2.5 py-1 capitalize", mode === m ? "bg-white text-slate-900 shadow-sm" : "text-slate-500")}>{tr(m)}</button>
            ))}
          </div>
        </div>

        {mode === "solid" ? (<>
            <div className="grid grid-cols-8 gap-1.5">
              {SOLIDS.map((c) => (
                <button key={c} onClick={() => commit({ ...canvas, background: c, backgroundGradient: null }, "bg")} title={tr(c)}
                  className={cn("aspect-square rounded-md ring-1 ring-slate-900/10", !g && canvas.background === c && "ring-2 ring-brand-600 ring-offset-1")} style={{ background: c }} />
              ))}
            </div>
            <div className="mt-3 flex items-center gap-2">
              <ColorPicker title={tr("Custom background color")} value={canvas.background} onChange={(c) => c && commit({ ...canvas, background: c, backgroundGradient: null }, "bg")} {...colorProps} />
              <span className="mono text-xs text-slate-500">{canvas.background}</span>
            </div>
          </>) : (<div className="space-y-3">
            <div className="grid grid-cols-6 gap-1.5">
              {GRADIENTS.map((x) => (
                <button key={x.label} title={tr(x.label)} aria-label={tr("{0} gradient", tr(x.label))} onClick={() => setGradient(x.g)}
                  className={cn("aspect-square rounded-md ring-1 ring-slate-900/10 transition hover:scale-105", g && JSON.stringify(g) === JSON.stringify(x.g) && "ring-2 ring-brand-600 ring-offset-1")} style={{ background: cssGradient(x.g) }} />
              ))}
            </div>
            {g && (<>
                <div className="h-10 rounded-md ring-1 ring-slate-900/10" style={{ background: cssGradient(g) }} />
                <div className="flex items-center justify-between gap-2">
                  <div className="flex rounded-md bg-slate-100 p-0.5 text-[11px] font-medium">
                    {(["linear", "radial"] as const).map((t) => (
                      <button key={t} onClick={() => patchGradient({ type: t }, "gt")} className={cn("rounded px-2.5 py-1 capitalize", g.type === t ? "bg-white text-slate-900 shadow-sm" : "text-slate-500")}>{tr(t)}</button>
                    ))}
                  </div>
                  <div className="flex items-center gap-0.5">
                    <ColorPicker title={tr("Start color")} value={g.from} onChange={(c) => c && patchGradient({ from: c }, "gf")} {...colorProps} />
                    {g.via ? (<ColorPicker title={tr("Middle color (choose “no color” to remove)")} allowNone value={g.via} onChange={(c) => patchGradient({ via: c }, "gv")} {...colorProps} />) : (<button title={tr("Add a middle color")} onClick={() => patchGradient({ via: "#ffffff" }, "gv")} className="flex h-9 w-8 items-center justify-center rounded-md text-lg leading-none text-slate-400 hover:bg-slate-100 hover:text-slate-700">+</button>)}
                    <ColorPicker title={tr("End color")} value={g.to} onChange={(c) => c && patchGradient({ to: c }, "gto")} {...colorProps} />
                  </div>
                </div>
                {g.type === "linear" && (<div className="flex items-center gap-2">
                    <div className="flex gap-1">
                      {[{ a: 0, I: ArrowRight }, { a: 45, I: ArrowDownRight }, { a: 90, I: ArrowDown }, { a: 315, I: ArrowUpRight }].map(({ a, I }) => (
                        <button key={a} title={`${a}°`} onClick={() => patchGradient({ angle: a }, "ga")}
                          className={cn("flex h-7 w-7 items-center justify-center rounded-md border", g.angle === a ? "border-brand-500 bg-brand-50 text-brand-700" : "border-slate-200 text-slate-500 hover:bg-slate-50")}><I className="h-3.5 w-3.5" /></button>
                      ))}
                    </div>
                    <div className="flex-1"><Slider label={tr("Angle")} value={g.angle} min={0} max={359} step={1} format={(v) => `${v}°`} onChange={(v) => patchGradient({ angle: v }, "ga")} /></div>
                  </div>)}
              </>)}
          </div>)}
      </section>

      {/* ===================== pattern ===================== */}
      <section>
        <p className={sectionTitle}>{tr("Pattern overlay")}</p>
        <div className="grid grid-cols-4 gap-1.5">
          <button onClick={() => setPattern(null)} className={cn(tile, "flex aspect-square flex-col items-center justify-center gap-1 text-[10px] text-slate-500", !p && "border-brand-500 ring-1 ring-brand-500/30")}>
            <Ban className="h-4 w-4" />{tr("None")}
          </button>
          {PATTERNS.map((x) => (
            <button key={x.kind} onClick={() => setPattern({ kind: x.kind, color: p?.color ?? "#1e3a8a", size: p?.size ?? (x.kind === "crosshatch" ? 10 : 18), opacity: p?.opacity ?? 0.12 })}
              className={cn(tile, "relative flex aspect-square flex-col items-center justify-end overflow-hidden pb-1 text-[10px] text-slate-600", p?.kind === x.kind && "border-brand-500 ring-1 ring-brand-500/30")}>
              <span className="absolute inset-1 rounded opacity-60" style={cssPattern(x.kind, "#334155", 7)} />
              <span className="relative rounded bg-white/90 px-1">{tr(x.label)}</span>
            </button>
          ))}
        </div>
        {p && (<div className="mt-3 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-slate-600">{tr("Pattern color")}</span>
              <ColorPicker title={tr("Pattern color")} value={p.color} onChange={(c) => c && patchPattern({ color: c }, "pc")} {...colorProps} />
            </div>
            <Slider label={tr("Spacing")} value={p.size} min={6} max={80} step={1} format={(v) => `${v} pt`} onChange={(v) => patchPattern({ size: v }, "ps")} />
            <Slider label={tr("Intensity")} value={p.opacity} min={0.02} max={0.6} step={0.01} format={(v) => `${Math.round(v * 100)}%`} onChange={(v) => patchPattern({ opacity: v }, "po")} />
          </div>)}
      </section>

      {/* ===================== background image ===================== */}
      <section>
        <p className={sectionTitle}>{tr("Background image")}</p>
        {canvas.backgroundImage ? (<div className="space-y-3">
            { }
            <img src={canvas.backgroundImage} alt="" className="h-28 w-full rounded-md border border-slate-200 object-cover" />
            <div className="flex rounded-md bg-slate-100 p-0.5 text-[11px] font-medium" role="group" aria-label={tr("Image fit")}>
              {(["cover", "contain"] as const).map((f) => (
                <button key={f} onClick={() => commit({ ...canvas, backgroundFit: f })} className={cn("flex-1 rounded py-1", (canvas.backgroundFit ?? "cover") === f ? "bg-white text-slate-900 shadow-sm" : "text-slate-500")}>
                  {f === "cover" ? tr("Fill page") : tr("Fit inside")}
                </button>
              ))}
            </div>
            <Slider label={tr("Opacity")} value={canvas.backgroundOpacity ?? 1} min={0.05} max={1} step={0.05} format={(v) => `${Math.round(v * 100)}%`} onChange={(v) => commit({ ...canvas, backgroundOpacity: v }, "bgop")} />
            <div className="grid grid-cols-2 gap-2">
              {advanced && (<label className="btn-secondary btn-sm cursor-pointer"><Upload className="h-3.5 w-3.5" />{" "}{tr("Replace")}
                  <input type="file" accept="image/png,image/jpeg" className="hidden" onChange={(e) => { onUploadBackground(e.target.files?.[0]); e.target.value = ""; }} />
                </label>)}
              <button onClick={() => commit({ ...canvas, backgroundImage: null })} className={cn("btn-secondary btn-sm", !advanced && "col-span-2")}>{tr("Remove image")}</button>
            </div>
          </div>) : advanced ? (<label className={cn(tile, "flex w-full cursor-pointer flex-col items-center justify-center gap-1 border-dashed py-6 text-sm text-slate-600")}>
            <Upload className="h-5 w-5 text-slate-400" />{" "}{tr("Upload background{0}", <span className="px-4 text-center text-[11px] text-slate-400">{tr("PNG or JPEG · shown above the background color")}</span>)}
            <input type="file" accept="image/png,image/jpeg" className="hidden" onChange={(e) => { onUploadBackground(e.target.files?.[0]); e.target.value = ""; }} />
          </label>) : <p className="text-xs text-slate-500"><Lock className="mr-1 inline h-3 w-3" />{tr("Background images require the Professional plan. Gradients and patterns are available on every plan.")}</p>}
      </section>

      {/* ===================== theme colours ===================== */}
      <section>
        <p className={sectionTitle}>{tr("Theme colors")}</p>
        <p className="mb-2 text-[11px] text-slate-500">{tr("Click a color to replace it everywhere it is used — text, shapes, icons, background and pattern.")}</p>
        <div className="flex flex-wrap gap-1">
          {colorProps.docColors.map((c) => (
            <ColorPicker key={c} title={tr("Replace {0}", c)} value={c} onChange={(to) => { if (to && to.toLowerCase() !== c.toLowerCase()) void replaceColor(c, to); }} {...colorProps} />
          ))}
        </div>
      </section>

      {/* ===================== guides ===================== */}
      <section>
        <p className={sectionTitle}>{tr("Guides (editor only)")}</p>
        <div className="space-y-2.5 rounded-lg border border-slate-200 p-3">
          <Toggle label={tr("Safe-area margins")} on={guides.margins} onChange={(v) => setGuides({ ...guides, margins: v })} />
          {guides.margins && <Slider label={tr("Margin")} value={guides.margin} min={8} max={120} step={1} format={(v) => `${v} pt`} onChange={(v) => setGuides({ ...guides, margin: v })} />}
          <Toggle label={tr("Center lines")} on={guides.center} onChange={(v) => setGuides({ ...guides, center: v })} />
          <Toggle label={tr("Layout grid")} on={guides.grid} onChange={(v) => setGuides({ ...guides, grid: v })} />
          {guides.grid && <Slider label={tr("Grid size")} value={guides.gridSize} min={8} max={100} step={1} format={(v) => `${v} pt`} onChange={(v) => setGuides({ ...guides, gridSize: v })} />}
          <p className="text-[11px] text-slate-500">{tr("Guides help you line things up and never appear on issued certificates.")}</p>
        </div>
      </section>
    </div>
  );
}

function Toggle({ label, on, onChange }: { label: string; on: boolean; onChange: (v: boolean) => void }) {
  return (
    <button type="button" role="switch" aria-checked={on} onClick={() => onChange(!on)} className="flex w-full items-center justify-between text-xs text-slate-700">
      {label}
      <span className={cn("relative inline-flex h-5 w-9 items-center rounded-full transition", on ? "bg-brand-600" : "bg-slate-300")}>
        <span className={cn("absolute flex h-4 w-4 items-center justify-center rounded-full bg-white shadow transition", on ? "left-[18px]" : "left-0.5")}>{on && <Check className="h-2.5 w-2.5 text-brand-600" />}</span>
      </span>
    </button>
  );
}
