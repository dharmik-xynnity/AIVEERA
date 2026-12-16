"use client";

import { useTr } from "#tr";
import { useMemo, useState } from "react";
import { Search } from "lucide-react";
import { makeElement, textHeight } from "@/lib/certificate/canvas-utils";
import { FONTS } from "@/lib/certificate/fonts";
import type { CanvasDesign, CanvasElement, FontKey } from "@/lib/types";
import { cn } from "@/lib/utils";
import { cssShadow } from "./TextEffects";

type TextProps = Partial<CanvasElement> & { text: string; font: FontKey };
interface Preset { label: string; p: TextProps; preview?: string; cls?: string }
interface Combo { label: string; parts: (TextProps & { dy: number })[] }

const tile = "rounded-lg border border-slate-200 bg-white transition hover:border-brand-300 hover:shadow-sm";
const sectionTitle = "mb-2 pt-2 text-[11px] font-semibold tracking-wider text-slate-500 uppercase";

const BASIC: Preset[] = [
  { label: "Add a heading", cls: "text-2xl font-bold text-slate-900", p: { text: "Add a heading", font: "playfair", fontSize: 40, bold: true, w: 520 } },
  { label: "Add a subheading", cls: "text-lg text-slate-800", p: { text: "Add a subheading", font: "montserrat", fontSize: 22, w: 420 } },
  { label: "Add body text", cls: "text-sm text-slate-700", p: { text: "Add body text", font: "lora", fontSize: 14, w: 360 } },
  { label: "Add a small caption", cls: "text-[11px] tracking-wide text-slate-500", p: { text: "Add a small caption", font: "raleway", fontSize: 10, w: 260, color: "#64748b" } },
];

const TITLES: Preset[] = [
  { label: "CERTIFICATE", cls: "text-lg font-bold tracking-[0.2em] text-amber-800", p: { text: "CERTIFICATE", font: "cinzel", fontSize: 44, bold: true, letterSpacing: 6, w: 600, color: "#7a5a12" } },
  { label: "of Achievement", cls: "text-3xl text-amber-700", p: { text: "of Achievement", font: "greatvibes", fontSize: 40, w: 420, color: "#b8860b" } },
  { label: "OF EXCELLENCE", cls: "text-sm tracking-[0.35em] text-slate-700", p: { text: "OF EXCELLENCE", font: "raleway", fontSize: 16, letterSpacing: 6, w: 420, color: "#334155" } },
  { label: "Certificate of Completion", cls: "text-xl font-bold text-blue-900", p: { text: "Certificate of Completion", font: "baskerville", fontSize: 34, bold: true, w: 620, color: "#1e3a8a" } },
  { label: "Certificate of Appreciation", cls: "text-xl italic text-rose-900", p: { text: "Certificate of Appreciation", font: "cormorant", fontSize: 40, italic: true, bold: true, w: 640, color: "#881337" } },
  { label: "CERTIFICATE OF PARTICIPATION", cls: "text-sm font-bold tracking-[0.15em] text-teal-800", p: { text: "CERTIFICATE OF PARTICIPATION", font: "oswald", fontSize: 30, bold: true, letterSpacing: 3, w: 640, color: "#115e59" } },
  { label: "Award of Recognition", cls: "text-3xl text-violet-900", p: { text: "Award of Recognition", font: "pinyon", fontSize: 44, w: 560, color: "#4c1d95" } },
  { label: "DIPLOMA", cls: "text-2xl font-bold tracking-[0.25em] text-slate-900", p: { text: "DIPLOMA", font: "garamond", fontSize: 52, bold: true, letterSpacing: 10, w: 520, color: "#0f172a" } },
  { label: "Certificate of Training", cls: "text-lg font-bold text-emerald-900", p: { text: "Certificate of Training", font: "merriweather", fontSize: 30, bold: true, w: 600, color: "#064e3b" } },
  { label: "Employee of the Month", cls: "text-3xl text-amber-700", p: { text: "Employee of the Month", font: "alexbrush", fontSize: 46, w: 560, color: "#b45309" } },
];

const STYLED: Preset[] = [
  { label: "Golden arch", cls: "text-lg font-bold tracking-[0.2em] text-amber-700", p: { text: "CERTIFICATE OF EXCELLENCE", font: "cinzel", fontSize: 30, bold: true, letterSpacing: 3, w: 560, color: "#b8860b", curve: 18, shadowColor: "#78350f", shadowBlur: 2, shadowDistance: 2, shadowAngle: 90, shadowOpacity: 0.45 } },
  { label: "Seal ribbon smile", cls: "text-sm tracking-[0.3em] text-slate-700", p: { text: "• OFFICIALLY VERIFIED •", font: "montserrat", fontSize: 14, letterSpacing: 4, w: 360, color: "#334155", curve: -40 } },
  { label: "Soft shadow title", cls: "text-2xl font-bold text-slate-900", p: { text: "Outstanding Achievement", font: "playfair", fontSize: 40, bold: true, w: 620, color: "#0f172a", shadowColor: "#0f172a", shadowBlur: 8, shadowDistance: 3, shadowAngle: 90, shadowOpacity: 0.3 } },
  { label: "Retro hard shadow", cls: "text-2xl font-bold uppercase text-rose-700", p: { text: "WINNER", font: "oswald", fontSize: 64, bold: true, letterSpacing: 4, w: 400, color: "#be123c", shadowColor: "#fbbf24", shadowBlur: 0, shadowDistance: 4, shadowAngle: 45, shadowOpacity: 1 } },
  { label: "Golden glow", cls: "text-3xl text-amber-600", p: { text: "Congratulations!", font: "greatvibes", fontSize: 54, w: 520, color: "#b45309", shadowColor: "#fde68a", shadowBlur: 14, shadowDistance: 0, shadowAngle: 0, shadowOpacity: 0.9 } },
  { label: "Lifted name", cls: "text-3xl text-blue-950", p: { text: "{{recipient}}", font: "parisienne", fontSize: 56, w: 620, autoFit: true, color: "#172554", shadowColor: "#1e3a8a", shadowBlur: 10, shadowDistance: 5, shadowAngle: 90, shadowOpacity: 0.25 } },
];

const PHRASES: Preset[] = [
  { label: "PROUDLY PRESENTED TO", cls: "text-[11px] tracking-[0.3em] text-slate-500", p: { text: "PROUDLY PRESENTED TO", font: "montserrat", fontSize: 11, letterSpacing: 4, w: 400, color: "#64748b" } },
  { label: "This is to certify that", cls: "text-sm italic text-slate-600", p: { text: "This is to certify that", font: "lora", fontSize: 15, italic: true, w: 420, color: "#475569" } },
  { label: "This certificate is awarded to", cls: "text-sm italic text-slate-600", p: { text: "This certificate is awarded to", font: "lora", fontSize: 14, italic: true, w: 420, color: "#475569" } },
  { label: "has successfully completed", cls: "text-sm text-slate-600", p: { text: "has successfully completed the course", font: "garamond", fontSize: 15, w: 440, color: "#475569" } },
  { label: "In recognition of…", cls: "text-sm italic text-slate-600", p: { text: "In recognition of outstanding dedication, commitment and exemplary performance.", font: "cormorant", fontSize: 17, italic: true, w: 520, color: "#334155" } },
  { label: "For successfully completing…", cls: "text-sm text-slate-600", p: { text: "for successfully completing {{course}} with a grade of {{grade}}.", font: "merriweather", fontSize: 12, w: 520, color: "#334155" } },
  { label: "With gratitude for…", cls: "text-sm text-slate-600", p: { text: "With heartfelt gratitude for your valuable contribution and service.", font: "lora", fontSize: 14, w: 500, color: "#475569" } },
  { label: "Given this day…", cls: "text-xs italic text-slate-500", p: { text: "Given on {{issueDate}}", font: "baskerville", fontSize: 11, italic: true, w: 300, color: "#64748b" } },
  { label: "Awarded by", cls: "text-xs tracking-[0.2em] text-slate-500", p: { text: "AWARDED BY {{organization}}", font: "raleway", fontSize: 10, letterSpacing: 2.5, w: 360, color: "#64748b", uppercase: true } },
  { label: "Valid until… (blank if no expiry)", cls: "text-xs text-slate-500", p: { text: "{{validUntil}}", font: "sans", fontSize: 9, w: 220, color: "#64748b" } },
  { label: "Quote", cls: "text-sm italic text-slate-700", p: { text: "“Excellence is not an act, but a habit.”", font: "cormorant", fontSize: 18, italic: true, w: 460, color: "#334155" } },
];

const NAMES: Preset[] = [
  { label: "Recipient (script)", cls: "text-3xl text-slate-800", p: { text: "{{recipient}}", font: "greatvibes", fontSize: 56, w: 600, autoFit: true, color: "#1f2937" } },
  { label: "Recipient (serif)", cls: "text-xl font-bold text-slate-900", p: { text: "{{recipient}}", font: "playfair", fontSize: 42, bold: true, w: 600, autoFit: true, color: "#0f172a" } },
  { label: "Recipient (elegant)", cls: "text-3xl text-slate-900", p: { text: "{{recipient}}", font: "pinyon", fontSize: 54, w: 600, autoFit: true, color: "#111827" } },
  { label: "RECIPIENT (MODERN)", cls: "text-lg font-bold tracking-[0.15em] text-slate-900", p: { text: "{{recipient}}", font: "oswald", fontSize: 40, bold: true, letterSpacing: 3, uppercase: true, w: 600, autoFit: true, color: "#0f172a" } },
  { label: "Course name", cls: "text-base font-bold text-blue-900", p: { text: "{{course}}", font: "montserrat", fontSize: 20, bold: true, w: 520, autoFit: true, color: "#1e3a8a" } },
  { label: "Signature", cls: "text-2xl text-blue-900", p: { text: "{{issuerName}}", font: "dancing", fontSize: 28, w: 240, color: "#1e3a8a" } },
  { label: "Signature (brush)", cls: "text-2xl text-slate-800", p: { text: "{{issuerName}}", font: "alexbrush", fontSize: 32, w: 260, color: "#1f2937" } },
];

const COMBOS: Combo[] = [
  { label: "Classic achievement", parts: [
    { dy: 0, text: "CERTIFICATE", font: "cinzel", fontSize: 44, bold: true, letterSpacing: 6, w: 600, color: "#7a5a12" },
    { dy: 52, text: "of Achievement", font: "greatvibes", fontSize: 36, w: 420, color: "#b8860b" },
    { dy: 110, text: "PROUDLY PRESENTED TO", font: "montserrat", fontSize: 11, letterSpacing: 4, w: 400, color: "#64748b" },
  ] },
  { label: "Modern completion", parts: [
    { dy: 0, text: "CERTIFICATE OF COMPLETION", font: "oswald", fontSize: 32, bold: true, letterSpacing: 3, w: 620, color: "#0f172a" },
    { dy: 46, text: "This is to certify that", font: "raleway", fontSize: 13, w: 400, color: "#475569" },
    { dy: 72, text: "{{recipient}}", font: "montserrat", fontSize: 36, bold: true, w: 600, autoFit: true, color: "#1d4ed8" },
    { dy: 122, text: "has successfully completed {{course}}", font: "raleway", fontSize: 13, w: 520, color: "#475569" },
  ] },
  { label: "Elegant appreciation", parts: [
    { dy: 0, text: "Certificate", font: "pinyon", fontSize: 58, w: 480, color: "#881337" },
    { dy: 64, text: "OF APPRECIATION", font: "cormorant", fontSize: 18, bold: true, letterSpacing: 6, w: 420, color: "#9f1239" },
    { dy: 100, text: "In recognition of outstanding dedication, commitment and exemplary performance.", font: "cormorant", fontSize: 16, italic: true, w: 520, color: "#334155" },
  ] },
  { label: "Arched award", parts: [
    { dy: 0, text: "AWARD OF EXCELLENCE", font: "cinzel", fontSize: 28, bold: true, letterSpacing: 3, w: 520, color: "#1e3a8a", curve: 15 },
    { dy: 86, text: "{{recipient}}", font: "greatvibes", fontSize: 52, w: 600, autoFit: true, color: "#0f172a", shadowColor: "#0f172a", shadowBlur: 6, shadowDistance: 2, shadowAngle: 90, shadowOpacity: 0.25 },
  ] },
];

export function TextPanel({ canvas, addElements }: { canvas: CanvasDesign; addElements: (els: CanvasElement[]) => void }) {
  const tr = useTr();
  const [query, setQuery] = useState("");
  const q = query.trim().toLowerCase();

  const make = (p: TextProps, y?: number) => {
    const el = makeElement("text", canvas, p);
    el.x = (canvas.width - el.w) / 2;
    el.h = textHeight(el);
    el.y = y ?? (canvas.height - el.h) / 2;
    return el;
  };
  const addOne = (p: TextProps) => addElements([make(p)]);
  const addCombo = (c: Combo) => {
    const total = Math.max(...c.parts.map((p) => p.dy)) + 60;
    const top = Math.max(20, (canvas.height - total) / 2);
    addElements(c.parts.map(({ dy, ...p }) => make(p, top + dy)));
  };

  const filter = (list: Preset[]) => list.filter((s) => !q || `${s.label} ${s.p.text}`.toLowerCase().includes(q));
  const groups = useMemo(() => [
    { title: tr("Certificate titles"), items: filter(TITLES) },
    { title: tr("Styled text"), items: filter(STYLED) },
    { title: tr("Phrases"), items: filter(PHRASES) },
    { title: tr("Names & signatures"), items: filter(NAMES) },
  // eslint-disable-next-line react-hooks/exhaustive-deps
  ], [q]);
  const combos = COMBOS.filter((c) => !q || `${c.label} ${c.parts.map((p) => p.text).join(" ")}`.toLowerCase().includes(q));
  const basics = filter(BASIC);

  const presetBtn = (s: Preset, i: number, align: "left" | "center" = "center") => (
    <button key={i} onClick={() => addOne(s.p)} title={s.p.text}
      className={cn(tile, "w-full px-3 py-2.5", align === "left" ? "text-left" : "text-center", s.cls)}
      style={{ fontFamily: FONTS[s.p.font].css, textShadow: cssShadow(s.p, 0.5) }}>
      {tr(s.label)}
    </button>
  );

  return (
    <div className="space-y-2">
      <label className="relative mb-3 block">
        <Search className="pointer-events-none absolute top-1/2 left-2.5 h-4 w-4 -translate-y-1/2 text-slate-400" />
        <input value={query} onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => e.stopPropagation()} className="input pl-8" placeholder={tr("Search text, e.g. completion")} aria-label={tr("Search text styles")} />
      </label>

      {basics.map((s, i) => presetBtn(s, i, "left"))}

      {combos.length > 0 && (
        <>
          <p className={sectionTitle}>{tr("Text combinations")}</p>
          <div className="grid grid-cols-2 gap-2">
            {combos.map((c) => (
              <button key={c.label} onClick={() => addCombo(c)} title={tr("Add “{0}”", tr(c.label))} className={cn(tile, "flex aspect-[1.35] flex-col items-center justify-center gap-0.5 overflow-hidden bg-amber-50/30 px-1.5 py-2")}>
                {c.parts.map((p, i) => (
                  <span key={i} className="block max-w-full truncate leading-tight" style={{
                    fontFamily: FONTS[p.font].css, fontSize: Math.max(5.5, Math.min(17, (p.fontSize ?? 16) * 0.3)), color: p.color ?? "#0f172a",
                    fontWeight: p.bold ? 700 : 400, fontStyle: p.italic ? "italic" : "normal", letterSpacing: (p.letterSpacing ?? 0) * 0.3, textShadow: cssShadow(p, 0.3),
                  }}>{p.text.replace("{{recipient}}", "John Smith").replace("{{course}}", "Web Development")}</span>
                ))}
                <span className="mt-1 text-[10px] text-slate-500">{tr(c.label)}</span>
              </button>
            ))}
          </div>
        </>
      )}

      {groups.map((g) => g.items.length > 0 && (
        <div key={g.title} className="space-y-2">
          <p className={sectionTitle}>{g.title}</p>
          {g.items.map((s, i) => presetBtn(s, i))}
        </div>
      ))}

      {q && !basics.length && !combos.length && groups.every((g) => !g.items.length) && (
        <p className="py-6 text-center text-xs text-slate-500">{tr("No text styles match “{0}”.", query)}</p>
      )}
    </div>
  );
}
