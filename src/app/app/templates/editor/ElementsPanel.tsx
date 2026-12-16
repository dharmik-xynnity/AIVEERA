"use client";

import { useTr } from "#tr";
import { useMemo, useState } from "react";
import {
  Anchor, Apple, Atom, Award, BadgeCheck, Bike, Bird, BookMarked, BookOpen, Brain, Briefcase, Building2, Cake, Calculator, Calendar, Camera,
  ChartLine, ChefHat, CircleCheck, Clock, Cloud, Clover, Code, Coffee, Compass, Cpu, Crosshair, Crown, Database, Dumbbell, Earth, FileBadge,
  FileText, Feather, Film, Fingerprint, Flag, Frame, Flame, FlaskConical, Gavel, Gem, Gift, Globe, GraduationCap, Hammer, HandHeart, Handshake,
  Heart, HeartPulse, Hospital, Image as ImageIcon, Infinity as InfinityIcon, Key, Landmark, Laptop, Leaf, Library, Lightbulb, Lock, Mail,
  MapPin, Medal, Mic, Microscope, Moon, Mountain, Music, Palette, Paintbrush, PartyPopper, Pencil, PenTool, Phone, Plane, Presentation,
  QrCode, Recycle, Ribbon, Rocket, Scale, School, Scroll, ScrollText, Search, Shapes, Shield, ShieldCheck, Signature, Slash, Smile, Snowflake,
  Sparkles, Sprout, Stamp, Star, Stethoscope, Sun, Target, ThumbsUp, TreePine, Trophy, Users, Wheat, Wrench, Zap, type LucideIcon,
} from "lucide-react";
import { makeElement } from "@/lib/certificate/canvas-utils";
import { EMOJI_GROUPS, VECTOR_SHAPES, rasterizeEmoji, rasterizeVector, sanitizeVector } from "@/lib/certificate/library-art";
import type { CanvasDesign, CanvasElement, CanvasElementType } from "@/lib/types";
import { cn } from "@/lib/utils";
import { ColorPicker } from "./controls";

const TABS = [
  { key: "shapes", label: "Shapes", title: "Shapes", icon: Shapes },
  { key: "components", label: "Certificate", title: "Certificate components", icon: Stamp },
  { key: "borders", label: "Borders", title: "Borders & frames", icon: Frame },
  { key: "icons", label: "Icons", title: "Icons", icon: Star },
  { key: "emojis", label: "Emojis", title: "Emojis", icon: Smile },
] as const;
type Tab = (typeof TABS)[number]["key"];

const ICON_GROUPS: { label: string; items: [string, LucideIcon][] }[] = [
  { label: "Awards", items: [["Award", Award], ["Trophy", Trophy], ["Medal", Medal], ["Star", Star], ["Crown", Crown], ["Ribbon", Ribbon], ["Badge check", BadgeCheck], ["Shield check", ShieldCheck], ["Gem", Gem], ["Sparkles", Sparkles], ["Target", Target], ["Rocket", Rocket], ["Flame", Flame], ["Zap", Zap], ["Flag", Flag], ["Circle check", CircleCheck]] },
  { label: "Education", items: [["Graduation cap", GraduationCap], ["Book open", BookOpen], ["Bookmarked", BookMarked], ["Library", Library], ["School", School], ["Scroll", Scroll], ["Scroll text", ScrollText], ["File badge", FileBadge], ["Pencil", Pencil], ["Pen tool", PenTool], ["Feather", Feather], ["Signature", Signature], ["Lightbulb", Lightbulb], ["Brain", Brain], ["Presentation", Presentation], ["Calculator", Calculator]] },
  { label: "Professions", items: [["Briefcase", Briefcase], ["Building", Building2], ["Landmark", Landmark], ["Scale", Scale], ["Gavel", Gavel], ["Stethoscope", Stethoscope], ["Heart pulse", HeartPulse], ["Hospital", Hospital], ["Microscope", Microscope], ["Flask", FlaskConical], ["Atom", Atom], ["Code", Code], ["Laptop", Laptop], ["CPU", Cpu], ["Database", Database], ["Chart", ChartLine], ["Wrench", Wrench], ["Hammer", Hammer], ["Paintbrush", Paintbrush], ["Palette", Palette], ["Chef hat", ChefHat], ["Camera", Camera], ["Film", Film], ["Mic", Mic], ["Music", Music], ["Plane", Plane]] },
  { label: "People & values", items: [["Users", Users], ["Handshake", Handshake], ["Hand heart", HandHeart], ["Heart", Heart], ["Thumbs up", ThumbsUp], ["Smile", Smile], ["Party", PartyPopper], ["Gift", Gift], ["Cake", Cake], ["Coffee", Coffee], ["Dumbbell", Dumbbell], ["Bike", Bike], ["Shield", Shield], ["Lock", Lock], ["Key", Key], ["Fingerprint", Fingerprint], ["Infinity", InfinityIcon]] },
  { label: "Nature & places", items: [["Leaf", Leaf], ["Sprout", Sprout], ["Tree", TreePine], ["Wheat", Wheat], ["Clover", Clover], ["Apple", Apple], ["Sun", Sun], ["Moon", Moon], ["Cloud", Cloud], ["Snowflake", Snowflake], ["Mountain", Mountain], ["Bird", Bird], ["Earth", Earth], ["Globe", Globe], ["Compass", Compass], ["Anchor", Anchor], ["Recycle", Recycle], ["Map pin", MapPin], ["Calendar", Calendar], ["Clock", Clock], ["Mail", Mail], ["Phone", Phone]] },
];

const KEEP_ATTRS = ["xmlns", "viewBox", "fill", "stroke", "stroke-width", "stroke-linecap", "stroke-linejoin", "d", "cx", "cy", "r", "rx", "ry", "x", "y", "x1", "y1", "x2", "y2", "points", "width", "height", "transform"];

/** Copies a rendered lucide <svg> into minimal, sanitizer-friendly markup that uses currentColor. */
function vectorFromDom(svg: SVGSVGElement, strokeWidth: number): string | null {
  const ns = "http://www.w3.org/2000/svg";
  const copy = (src: Element): Element => {
    const out = document.createElementNS(ns, src.tagName.toLowerCase());
    for (const a of KEEP_ATTRS) {
      const v = src.getAttribute(a);
      if (v !== null && !(src === svg && (a === "width" || a === "height"))) out.setAttribute(a, v);
    }
    for (const child of Array.from(src.children)) out.appendChild(copy(child));
    return out;
  };
  const root = copy(svg);
  root.setAttribute("xmlns", ns);
  root.setAttribute("stroke", "currentColor");
  root.setAttribute("stroke-width", String(strokeWidth));
  root.setAttribute("fill", "none");
  return sanitizeVector(new XMLSerializer().serializeToString(root));
}

const sectionTitle = "mb-2 text-[11px] font-semibold tracking-wider text-slate-500 uppercase";
const tile = "rounded-lg border border-slate-200 bg-white transition hover:border-brand-300 hover:shadow-sm";

export function ElementsPanel({ canvas, add, addElements, flash, colorProps, signatureSlots = false }: {
  canvas: CanvasDesign;
  add: (type: CanvasElementType, props?: Partial<CanvasElement>) => void;
  addElements: (els: CanvasElement[]) => void;
  flash: (ok: boolean, text: string) => void;
  colorProps: { docColors: string[]; brandColors: string[] };
  /** offer signature slots bound to a signatory (organization templates, AV-77) */
  signatureSlots?: boolean;
}) {
  const tr = useTr();
  const [tab, setTab] = useState<Tab>("shapes");
  const [query, setQuery] = useState("");
  const [iconColor, setIconColor] = useState("#1d4ed8");
  const [iconStroke, setIconStroke] = useState(1.75);
  const [borderColor, setBorderColor] = useState("#b8860b");
  const [busy, setBusy] = useState(false);
  const W = canvas.width;
  const H = canvas.height;
  const mk = (type: CanvasElementType, props: Partial<CanvasElement>) => makeElement(type, canvas, props);

  const centred = (size: number, extra: Partial<CanvasElement>): Partial<CanvasElement> => ({ w: size, h: size, x: (W - size) / 2, y: (H - size) / 2, fit: "contain", source: "library", ...extra });

  const addVector = async (svg: string, color: string, name: string, size: number) => {
    if (busy) return;
    setBusy(true);
    try {
      const src = await rasterizeVector(svg, color);
      add("image", centred(size, { src, vector: svg, tint: color, name }));
    } catch (e) {
      flash(false, (e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const addIcon = (target: HTMLElement, name: string) => {
    const svg = target.querySelector("svg");
    const vector = svg ? vectorFromDom(svg, iconStroke) : null;
    if (!vector) return flash(false, "This icon could not be added.");
    addVector(vector, iconColor, name, 72);
  };
  const addEmoji = (emoji: string, name: string) => {
    try {
      add("image", centred(72, { src: rasterizeEmoji(emoji), emoji, name: `Emoji · ${name.split(" ")[0]}` }));
    } catch {
      flash(false, "Emoji rendering is not supported in this browser.");
    }
  };

  // ---------------- borders (native shapes so they stay crisp and fully editable) ----------------
  const c = borderColor;
  const frame = (inset: number, sw: number, name: string, radius = 0) => mk("rect", { x: inset, y: inset, w: W - inset * 2, h: H - inset * 2, fill: null, stroke: c, strokeWidth: sw, radius, name });
  const corners = (len: number, thick: number, inset: number, name: string) => {
    const els: CanvasElement[] = [];
    for (const [x, y, sx, sy] of [[inset, inset, 1, 1], [W - inset, inset, -1, 1], [inset, H - inset, 1, -1], [W - inset, H - inset, -1, -1]] as const) {
      els.push(mk("rect", { x: sx > 0 ? x : x - len, y: sy > 0 ? y : y - thick, w: len, h: thick, fill: c, stroke: null, name: `${name} (h)` }));
      els.push(mk("rect", { x: sx > 0 ? x : x - thick, y: sy > 0 ? y : y - len, w: thick, h: len, fill: c, stroke: null, name: `${name} (v)` }));
    }
    return els;
  };
  const diamonds = (inset: number, size: number) =>
    ([[inset, inset], [W - inset, inset], [inset, H - inset], [W - inset, H - inset]] as const).map(([x, y]) =>
      mk("rect", { x: x - size / 2, y: y - size / 2, w: size, h: size, rotation: 45, fill: c, stroke: null, name: "Corner ornament" }));
  const BORDERS: { label: string; build: () => CanvasElement[]; preview: React.ReactNode }[] = [
    { label: tr("Simple frame"), build: () => [frame(22, 3, "Frame")], preview: <div className="absolute inset-1.5 border-2" style={{ borderColor: c }} /> },
    { label: tr("Double frame"), build: () => [frame(16, 5, "Outer frame"), frame(30, 1.2, "Inner frame")], preview: <><div className="absolute inset-1 border-[3px]" style={{ borderColor: c }} /><div className="absolute inset-2.5 border" style={{ borderColor: c }} /></> },
    { label: tr("Thick & thin"), build: () => [frame(14, 10, "Outer band"), frame(32, 1.5, "Inner line")], preview: <><div className="absolute inset-0.5 border-[5px]" style={{ borderColor: c }} /><div className="absolute inset-3 border" style={{ borderColor: c }} /></> },
    { label: tr("Triple line"), build: () => [frame(14, 1.2, "Line 1"), frame(20, 3, "Line 2"), frame(28, 1.2, "Line 3")], preview: <><div className="absolute inset-1 border" style={{ borderColor: c }} /><div className="absolute inset-2 border-2" style={{ borderColor: c }} /><div className="absolute inset-3.5 border" style={{ borderColor: c }} /></> },
    { label: tr("Rounded frame"), build: () => [frame(22, 3, "Rounded frame", 24)], preview: <div className="absolute inset-1.5 rounded-lg border-2" style={{ borderColor: c }} /> },
    { label: tr("Dashed-look inset"), build: () => [frame(12, 1, "Hairline"), frame(24, 6, "Band", 6), frame(36, 1, "Hairline 2")], preview: <><div className="absolute inset-0.5 border" style={{ borderColor: c }} /><div className="absolute inset-2 rounded border-[3px]" style={{ borderColor: c }} /><div className="absolute inset-4 border" style={{ borderColor: c }} /></> },
    { label: tr("Corner brackets"), build: () => corners(90, 5, 24, "Corner"), preview: <>{["top-1.5 left-1.5 border-t-2 border-l-2", "top-1.5 right-1.5 border-t-2 border-r-2", "bottom-1.5 left-1.5 border-b-2 border-l-2", "bottom-1.5 right-1.5 border-b-2 border-r-2"].map((k) => <div key={k} className={cn("absolute h-3 w-3", k)} style={{ borderColor: c }} />)}</> },
    { label: tr("Framed corners"), build: () => [frame(28, 1.2, "Frame"), ...corners(60, 6, 18, "Corner")], preview: <><div className="absolute inset-2 border" style={{ borderColor: c }} />{["top-1 left-1 border-t-[3px] border-l-[3px]", "top-1 right-1 border-t-[3px] border-r-[3px]", "bottom-1 left-1 border-b-[3px] border-l-[3px]", "bottom-1 right-1 border-b-[3px] border-r-[3px]"].map((k) => <div key={k} className={cn("absolute h-2.5 w-2.5", k)} style={{ borderColor: c }} />)}</> },
    { label: tr("Ornate corners"), build: () => [frame(20, 4, "Outer frame"), frame(34, 1, "Inner frame"), ...diamonds(27, 18)], preview: <><div className="absolute inset-1 border-2" style={{ borderColor: c }} /><div className="absolute inset-2.5 border" style={{ borderColor: c }} />{["top-0.5 left-0.5", "top-0.5 right-0.5", "bottom-0.5 left-0.5", "bottom-0.5 right-0.5"].map((k) => <div key={k} className={cn("absolute h-2 w-2 rotate-45", k)} style={{ background: c }} />)}</> },
    { label: tr("Top & bottom bands"), build: () => [mk("rect", { x: 0, y: 0, w: W, h: 26, fill: c, stroke: null, name: "Top band" }), mk("rect", { x: 0, y: H - 26, w: W, h: 26, fill: c, stroke: null, name: "Bottom band" })], preview: <><div className="absolute inset-x-0 top-0 h-2" style={{ background: c }} /><div className="absolute inset-x-0 bottom-0 h-2" style={{ background: c }} /></> },
    { label: tr("Side band"), build: () => [mk("rect", { x: 0, y: 0, w: 56, h: H, fill: c, stroke: null, name: "Side band" }), mk("rect", { x: 64, y: 0, w: 3, h: H, fill: c, stroke: null, name: "Side rule" })], preview: <><div className="absolute inset-y-0 left-0 w-2.5" style={{ background: c }} /><div className="absolute inset-y-0 left-3 w-px" style={{ background: c }} /></> },
    { label: tr("Header & footer rules"), build: () => [mk("line", { x: 60, y: 46, w: W - 120, h: 8, stroke: c, strokeWidth: 2, name: "Header rule" }), mk("line", { x: 60, y: H - 54, w: W - 120, h: 8, stroke: c, strokeWidth: 2, name: "Footer rule" })], preview: <><div className="absolute inset-x-2 top-2 h-px" style={{ background: c }} /><div className="absolute inset-x-2 bottom-2 h-px" style={{ background: c }} /></> },
  ];

  const q = query.trim().toLowerCase();
  const iconGroups = useMemo(() => ICON_GROUPS.map((g) => ({ ...g, items: g.items.filter(([n]) => !q || n.toLowerCase().includes(q)) })).filter((g) => g.items.length), [q]);
  const emojiGroups = useMemo(() => EMOJI_GROUPS.map((g) => ({ ...g, items: g.items.filter(([, n]) => !q || n.includes(q)) })).filter((g) => g.items.length), [q]);

  return (
    <div className="-mx-4 -mt-4">
      {/* tab strip */}
      <div role="tablist" aria-label={tr("Element categories")} className="sticky -top-4 z-10 grid grid-cols-5 gap-0.5 border-b border-slate-200 bg-white px-2 py-2">
        {TABS.map((t) => (
          <button key={t.key} role="tab" aria-selected={tab === t.key} title={tr(t.title)} onClick={() => { setTab(t.key); setQuery(""); }}
            className={cn("flex min-w-0 flex-col items-center gap-1 rounded-md px-0.5 py-1.5 text-[10.5px] font-medium transition", tab === t.key ? "bg-brand-50 text-brand-700 ring-1 ring-brand-200" : "text-slate-500 hover:bg-slate-50 hover:text-slate-800")}>
            <t.icon className="h-4 w-4" />
            <span className="max-w-full truncate">{tr(t.label)}</span>
          </button>
        ))}
      </div>

      <div className="space-y-5 p-4">
        {(tab === "icons" || tab === "emojis") && (<label className="relative block">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input value={query} onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => e.stopPropagation()} className="input pl-8" placeholder={tab === "icons" ? tr("Search icons, e.g. trophy") : tr("Search emojis, e.g. medal")} aria-label={tr("Search")} />
          </label>)}

        {tab === "shapes" && (<>
            <section>
              <p className={sectionTitle}>{tr("Basic shapes")}</p>
              <div className="grid grid-cols-4 gap-2">
                {[
                  { t: "Rectangle", el: () => add("rect", { fill: "#1d4ed8" }), node: <div className="h-8 w-8 bg-brand-700" /> },
                  { t: "Rounded rectangle", el: () => add("rect", { fill: "#06b6d4", radius: 18 }), node: <div className="h-8 w-8 rounded-lg bg-cyan-500" /> },
                  { t: "Pill", el: () => add("rect", { w: 200, h: 56, fill: "#4f46e5", radius: 28 }), node: <div className="h-4 w-9 rounded-full bg-indigo-600" /> },
                  { t: "Circle", el: () => add("ellipse", { fill: "#f59e0b" }), node: <div className="h-8 w-8 rounded-full bg-amber-500" /> },
                  { t: "Square outline", el: () => add("rect", { fill: null, stroke: "#1e3a8a", strokeWidth: 4 }), node: <div className="h-8 w-8 border-[3px] border-blue-900" /> },
                  { t: "Rounded outline", el: () => add("rect", { fill: null, stroke: "#0f766e", strokeWidth: 4, radius: 18 }), node: <div className="h-8 w-8 rounded-lg border-[3px] border-teal-700" /> },
                  { t: "Ring", el: () => add("ellipse", { fill: null, stroke: "#10b981", strokeWidth: 6 }), node: <div className="h-8 w-8 rounded-full border-4 border-emerald-500" /> },
                  { t: "Dot", el: () => add("ellipse", { w: 16, h: 16, fill: "#b8860b" }), node: <div className="h-3 w-3 rounded-full bg-amber-600" /> },
                ].map((s) => (
                  <button key={s.t} title={tr(s.t)} aria-label={tr(s.t)} onClick={s.el} className={cn(tile, "flex aspect-square items-center justify-center")}>{tr(s.node)}</button>
                ))}
              </div>
            </section>
            <section>
              <p className={sectionTitle}>{tr("Lines & dividers")}</p>
              <div className="grid grid-cols-4 gap-2">
                {[
                  { t: "Line", el: () => add("line"), node: <div className="h-0.5 w-8 bg-slate-700" /> },
                  { t: "Thick line", el: () => add("line", { strokeWidth: 5, stroke: "#1e293b" }), node: <div className="h-1.5 w-8 bg-slate-800" /> },
                  { t: "Vertical line", el: () => add("line", { w: 160, rotation: 90, x: W / 2 - 80, y: H / 2 - 4 }), node: <div className="h-8 w-0.5 bg-slate-700" /> },
                  { t: "Accent bar", el: () => add("rect", { w: 160, h: 8, fill: "#d4a017" }), node: <div className="h-1.5 w-8 bg-amber-500" /> },
                  { t: "Diamond divider", el: () => {
                    const y = H / 2;
                    addElements([
                      mk("line", { x: W / 2 - 150, y: y - 4, w: 135, h: 8, stroke: "#b8860b", strokeWidth: 1.2, name: "Divider left" }),
                      mk("rect", { x: W / 2 - 6, y: y - 6, w: 12, h: 12, rotation: 45, fill: "#b8860b", stroke: null, name: "Divider ornament" }),
                      mk("line", { x: W / 2 + 15, y: y - 4, w: 135, h: 8, stroke: "#b8860b", strokeWidth: 1.2, name: "Divider right" }),
                    ]);
                  }, node: <div className="flex items-center gap-0.5"><div className="h-px w-3 bg-amber-600" /><div className="h-1.5 w-1.5 rotate-45 bg-amber-600" /><div className="h-px w-3 bg-amber-600" /></div> },
                  { t: "Dot divider", el: () => {
                    const y = H / 2;
                    addElements([
                      mk("line", { x: W / 2 - 140, y: y - 4, w: 125, h: 8, stroke: "#334155", strokeWidth: 0.8, name: "Divider left" }),
                      mk("ellipse", { x: W / 2 - 5, y: y - 5, w: 10, h: 10, fill: "#334155", stroke: null, name: "Divider dot" }),
                      mk("line", { x: W / 2 + 15, y: y - 4, w: 125, h: 8, stroke: "#334155", strokeWidth: 0.8, name: "Divider right" }),
                    ]);
                  }, node: <div className="flex items-center gap-0.5"><div className="h-px w-3 bg-slate-600" /><div className="h-1.5 w-1.5 rounded-full bg-slate-600" /><div className="h-px w-3 bg-slate-600" /></div> },
                  { t: "Double rule", el: () => addElements([
                    mk("line", { x: W / 2 - 150, y: H / 2 - 6, w: 300, h: 8, stroke: "#1e3a8a", strokeWidth: 2, name: "Rule top" }),
                    mk("line", { x: W / 2 - 150, y: H / 2, w: 300, h: 8, stroke: "#1e3a8a", strokeWidth: 0.8, name: "Rule bottom" }),
                  ]), node: <div className="space-y-0.5"><div className="h-0.5 w-8 bg-blue-900" /><div className="h-px w-8 bg-blue-900" /></div> },
                  { t: "Rounded bar", el: () => add("rect", { w: 240, h: 4, fill: "#0f172a", radius: 2 }), node: <div className="h-1 w-8 rounded-full bg-slate-900" /> },
                ].map((s) => (
                  <button key={s.t} title={tr(s.t)} aria-label={tr(s.t)} onClick={s.el} className={cn(tile, "flex aspect-square items-center justify-center")}>{tr(s.node)}</button>
                ))}
              </div>
            </section>
            <section>
              <p className={sectionTitle}>{tr("Graphic shapes")}</p>
              <div className="grid grid-cols-4 gap-2">
                {VECTOR_SHAPES.map((s) => (
                  <button key={s.key} title={tr(s.label)} aria-label={tr(s.label)} disabled={busy} onClick={() => addVector(s.svg, s.color, s.label, 120)}
                    className={cn(tile, "flex aspect-square items-center justify-center p-2.5 disabled:opacity-50")}>
                    <span className="block h-full w-full" style={{ color: s.color }} dangerouslySetInnerHTML={{ __html: s.svg.replace("<svg ", '<svg width="100%" height="100%" ') }} />
                  </button>
                ))}
              </div>
              <p className="mt-2 text-[11px] text-slate-500">{tr("Graphic shapes can be recoloured from the toolbar after you add them.")}</p>
            </section>
          </>)}

        {tab === "components" && (<section>
            <p className={sectionTitle}>{tr("Certificate components")}</p>
            <div className="grid grid-cols-2 gap-2">
              <PanelBtn icon={<QrCode className="h-5 w-5" />} label={tr("Verification QR")} onClick={() => add("qr")} />
              <PanelBtn icon={<Stamp className="h-5 w-5" />} label={tr("Seal / badge")} onClick={() => add("seal")} />
              <PanelBtn icon={<ImageIcon className="h-5 w-5" />} label={tr("Organization logo")} onClick={() => add("logo")} />
              <PanelBtn icon={<FileText className="h-5 w-5" />} label={tr("Signature block")} onClick={() => {
                const x = W / 2 - 100;
                const y = H - 130;
                addElements([
                  mk("line", { x: x + 15, y: y - 4, w: 170, h: 8, stroke: "#334155", strokeWidth: 0.8, name: "Signature line" }),
                  mk("text", { x, y: y + 6, w: 200, text: "{{issuerName}}", font: "lora", fontSize: 12, bold: true, color: "#1f2937" }),
                  mk("text", { x, y: y + 24, w: 200, text: "{{issuerDesignation}}", font: "lora", fontSize: 10, color: "#64748b" }),
                ]);
              }} />
              {signatureSlots && (
                <PanelBtn icon={<Signature className="h-5 w-5" />} label={tr("Signature slot")} onClick={() => add("signature", { y: H - 150 })} />
              )}
              <PanelBtn icon={<Crosshair className="h-5 w-5" />} label={tr("Certificate ID")} onClick={() => add("text", { text: "Certificate ID: {{certificateId}}", font: "sans", fontSize: 9, color: "#64748b", w: 260 })} />
              <PanelBtn icon={<Slash className="h-5 w-5" />} label={tr("Verification URL")} onClick={() => add("text", { text: "Verify at {{verifyUrl}}", font: "sans", fontSize: 8, color: "#94a3b8", w: 360 })} />
              <PanelBtn icon={<Calendar className="h-5 w-5" />} label={tr("Issue date")} onClick={() => add("text", { text: "Issued {{issueDate}}", font: "lora", fontSize: 11, color: "#334155", w: 220 })} />
              <PanelBtn icon={<Award className="h-5 w-5" />} label={tr("Grade")} onClick={() => add("text", { text: "Grade: {{grade}}", font: "lora", fontSize: 12, bold: true, color: "#1f2937", w: 200 })} />
              <PanelBtn icon={<Users className="h-5 w-5" />} label={tr("Two signatures")} onClick={() => {
                const y = H - 130;
                const block = (cx: number, name: string, role: string): CanvasElement[] => [
                  mk("line", { x: cx - 85, y: y - 4, w: 170, h: 8, stroke: "#334155", strokeWidth: 0.8, name: "Signature line" }),
                  mk("text", { x: cx - 100, y: y + 6, w: 200, text: name, font: "lora", fontSize: 12, bold: true, color: "#1f2937" }),
                  mk("text", { x: cx - 100, y: y + 24, w: 200, text: role, font: "lora", fontSize: 10, color: "#64748b" }),
                ];
                addElements([...block(W * 0.27, "{{issuerName}}", "{{issuerDesignation}}"), ...block(W * 0.73, "Authorized Signatory", "Director")]);
              }} />
              <PanelBtn icon={<Ribbon className="h-5 w-5" />} label={tr("Award ribbon")} onClick={() => {
                const shape = VECTOR_SHAPES.find((s) => s.key === "ribbon")!;
                addVector(shape.svg, "#b91c1c", "Award ribbon", 160);
              }} />
              <PanelBtn icon={<Sparkles className="h-5 w-5" />} label={tr("Laurel wreath")} onClick={() => {
                const shape = VECTOR_SHAPES.find((s) => s.key === "laurel")!;
                addVector(shape.svg, "#b8860b", "Laurel wreath", 150);
              }} />
            </div>
            <p className="mt-3 rounded-md bg-brand-50 p-2.5 text-[11px] text-brand-900">{tr("QR codes, logos, seals and fields are generated automatically for every issued certificate.")}</p>
          </section>)}

        {tab === "borders" && (<section>
            <div className="mb-3 flex items-center justify-between">
              <p className="text-[11px] font-semibold tracking-wider text-slate-500 uppercase">{tr("Border color")}</p>
              <ColorPicker title={tr("Border color")} value={borderColor} onChange={(v) => v && setBorderColor(v)} {...colorProps} />
            </div>
            <div className="grid grid-cols-3 gap-2">
              {BORDERS.map((b) => (
                <button key={b.label} title={tr(b.label)} onClick={() => addElements(b.build())} className="group text-left">
                  <div className={cn(tile, "relative aspect-[1.41] overflow-hidden bg-amber-50/30")}>{tr(b.preview)}</div>
                  <p className="mt-1 truncate text-[10.5px] text-slate-600 group-hover:text-slate-900">{tr(b.label)}</p>
                </button>
              ))}
            </div>
            <p className="mt-3 text-[11px] text-slate-500">{tr("Borders are built from regular shapes — resize, recolor or remove any part from the Layers panel.")}</p>
          </section>)}

        {tab === "icons" && (<>
            <div className="flex items-center gap-3 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
              <span className="text-xs font-medium text-slate-600">{tr("Color")}</span>
              <ColorPicker title={tr("Icon color")} value={iconColor} onChange={(v) => v && setIconColor(v)} {...colorProps} />
              <label className="ml-auto flex items-center gap-2 text-xs text-slate-600">{tr("Weight")}
                <input type="range" min={1} max={3} step={0.25} value={iconStroke} onChange={(e) => setIconStroke(Number(e.target.value))} className="w-20 accent-[#1d55e0]" aria-label={tr("Icon stroke weight")} />
              </label>
            </div>
            {iconGroups.map((g) => (
              <section key={g.label}>
                <p className={sectionTitle}>{tr(g.label)}</p>
                <div className="grid grid-cols-5 gap-1.5">
                  {g.items.map(([name, Icon]) => (
                    <button key={name} title={name} aria-label={tr("Add {0} icon", name)} disabled={busy} onClick={(e) => addIcon(e.currentTarget, name)}
                      className={cn(tile, "flex aspect-square items-center justify-center disabled:opacity-50")} style={{ color: iconColor }}>
                      <Icon className="h-6 w-6" strokeWidth={iconStroke} />
                    </button>
                  ))}
                </div>
              </section>
            ))}
            {!iconGroups.length && <p className="py-6 text-center text-xs text-slate-500">{tr("No icons match “{0}”.", query)}</p>}
          </>)}

        {tab === "emojis" && (<>
            {emojiGroups.map((g) => (
              <section key={g.label}>
                <p className={sectionTitle}>{tr(g.label)}</p>
                <div className="grid grid-cols-6 gap-1">
                  {g.items.map(([e, n]) => (
                    <button key={e} title={n} aria-label={tr("Add {0} emoji", n)} onClick={() => addEmoji(e, n)}
                      className="flex aspect-square items-center justify-center rounded-md text-2xl transition hover:bg-slate-100">{e}</button>
                  ))}
                </div>
              </section>
            ))}
            {!emojiGroups.length && <p className="py-6 text-center text-xs text-slate-500">{tr("No emojis match “{0}”.", query)}</p>}
            <p className="text-[11px] text-slate-500">{tr("Emojis are placed as images so they look the same in the PDF on every device.")}</p>
          </>)}
      </div>
    </div>
  );
}

function PanelBtn({ icon, label, onClick }: { icon: React.ReactNode; label: string; onClick: () => void }) {
  return (
    <button onClick={onClick} className={cn(tile, "flex flex-col items-center gap-1.5 px-2 py-3 text-xs font-medium text-slate-700")}>
      <span className="text-brand-700">{icon}</span>{label}
    </button>
  );
}
