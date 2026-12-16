"use client";

import { useTr } from "#tr";
import { useEffect, useRef, useState, useLayoutEffect } from "react";
import { Lock, RotateCw } from "lucide-react";
import { CertificateSvg } from "@/components/certificate/CertificateSvg";
import { DEFAULT_DESIGN } from "@/lib/defaults";
import { FONTS } from "@/lib/certificate/fonts";
import { textHeight } from "@/lib/certificate/canvas-utils";
import type { PageGuides } from "./PagePanel";
import type { RenderData } from "@/lib/certificate/layout";
import type { CanvasDesign, CanvasElement } from "@/lib/types";

type Handle = "nw" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w";
const HANDLES: { h: Handle; sx: number; sy: number; cursor: string }[] = [
  { h: "nw", sx: -1, sy: -1, cursor: "nwse-resize" }, { h: "n", sx: 0, sy: -1, cursor: "ns-resize" }, { h: "ne", sx: 1, sy: -1, cursor: "nesw-resize" },
  { h: "e", sx: 1, sy: 0, cursor: "ew-resize" }, { h: "se", sx: 1, sy: 1, cursor: "nwse-resize" }, { h: "s", sx: 0, sy: 1, cursor: "ns-resize" },
  { h: "sw", sx: -1, sy: 1, cursor: "nesw-resize" }, { h: "w", sx: -1, sy: 0, cursor: "ew-resize" },
];

function handlesFor(el: CanvasElement) {
  if (el.type === "text" || el.type === "line") return HANDLES.filter((h) => h.sy === 0 || (el.type === "text" && h.sx !== 0));
  return HANDLES;
}
const outlineOnly = (el: CanvasElement) => (el.type === "rect" || el.type === "ellipse") && !el.fill;
const keepsAspect =(el: CanvasElement) => ["image", "logo", "qr", "seal", "text"].includes(el.type);

type Gesture =
  | { mode: "move"; sx: number; sy: number; snap: CanvasDesign; ids: string[]; primary: string; moved: boolean }
  | { mode: "resize"; sx: number; sy: number; snap: CanvasDesign; id: string; hx: number; hy: number }
  | { mode: "rotate"; snap: CanvasDesign; id: string }
  | { mode: "marquee"; sx: number; sy: number; additive: boolean; base: string[] };

export function Stage({
  canvas, pageGuides, data, zoom, selected, editingId, onSelect, onLive, onBegin, onEnd, onEditText, onTextInput, onStopEditing, onZoom,
}: {
  canvas: CanvasDesign;
  data: RenderData;
  zoom: number;
  pageGuides?: PageGuides;
  selected: string[];
  editingId: string | null;
  onSelect: (ids: string[]) => void;
  onLive: (c: CanvasDesign) => void;
  onBegin: () => void;
  onEnd: () => void;
  onEditText: (id: string) => void;
  onTextInput: (id: string, text: string) => void;
  onStopEditing: () => void;
  onZoom: (z: number) => void;
}) {
  const tr = useTr();
  const pageRef = useRef<HTMLDivElement>(null);
  const gesture = useRef<Gesture | null>(null);
  const [guides, setGuides] = useState<{ v: number[]; h: number[] }>({ v: [], h: [] });
  const [marquee, setMarquee] = useState<{ x: number; y: number; w: number; h: number } | null>(null);
  const W = canvas.width;
  const H = canvas.height;
  const live = useRef({ canvas, zoom, selected });
  useLayoutEffect(() => { live.current = { canvas, zoom, selected }; });

  const toPage = (cx: number, cy: number) => {
    const r = pageRef.current!.getBoundingClientRect();
    return { x: (cx - r.left) / live.current.zoom, y: (cy - r.top) / live.current.zoom };
  };

  useEffect(() => {
    const move = (e: PointerEvent) => {
      const g = gesture.current;
      if (!g) return;
      // a gesture only continues while the primary button is held (covers releases outside the window / missed pointerup)
      if (!(e.buttons & 1)) {
        up();
        return;
      }
      const z = live.current.zoom;
      if (g.mode === "move") {
        let dx = (e.clientX - g.sx) / z;
        let dy = (e.clientY - g.sy) / z;
        if (!g.moved && Math.hypot(dx, dy) < 2 / z) return;
        g.moved = true;
        const prim = g.snap.elements.find((x) => x.id === g.primary)!;
        const th = 6 / z;
        const others = g.snap.elements.filter((x) => !g.ids.includes(x.id) && !x.hidden);
        const xt = [0, W / 2, W, ...others.flatMap((o) => [o.x, o.x + o.w / 2, o.x + o.w])];
        const yt = [0, H / 2, H, ...others.flatMap((o) => [o.y, o.y + o.h / 2, o.y + o.h])];
        const vx: number[] = [];
        const hy: number[] = [];
        if (!e.altKey) {
          let best = th;
          let off = 0;
          for (const ex of [prim.x + dx, prim.x + dx + prim.w / 2, prim.x + dx + prim.w])
            for (const t of xt) if (Math.abs(t - ex) < best) { best = Math.abs(t - ex); off = t - ex; vx[0] = t; }
          dx += off;
          best = th;
          off = 0;
          for (const ey of [prim.y + dy, prim.y + dy + prim.h / 2, prim.y + dy + prim.h])
            for (const t of yt) if (Math.abs(t - ey) < best) { best = Math.abs(t - ey); off = t - ey; hy[0] = t; }
          dy += off;
        }
        setGuides({ v: vx.filter((v) => v !== undefined), h: hy.filter((v) => v !== undefined) });
        onLive({ ...g.snap, elements: g.snap.elements.map((el) => (g.ids.includes(el.id) && !el.locked ? { ...el, x: Math.round((el.x + dx) * 10) / 10, y: Math.round((el.y + dy) * 10) / 10 } : el)) });
      } else if (g.mode === "resize") {
        const o = g.snap.elements.find((x) => x.id === g.id)!;
        const dx = (e.clientX - g.sx) / z;
        const dy = (e.clientY - g.sy) / z;
        const t = (o.rotation * Math.PI) / 180;
        const cos = Math.cos(t);
        const sin = Math.sin(t);
        const ldx = dx * cos + dy * sin;
        const ldy = -dx * sin + dy * cos;
        let nw = o.w + g.hx * ldx;
        let nh = o.h + g.hy * ldy;
        if (g.hx && g.hy && (keepsAspect(o) || e.shiftKey)) {
          const s = Math.max(0.05, (nw / o.w + nh / o.h) / 2);
          nw = o.w * s;
          nh = o.h * s;
        }
        nw = Math.max(6, nw);
        nh = Math.max(4, nh);
        let next: CanvasElement = { ...o, w: nw, h: nh };
        if (o.type === "text") {
          if (g.hx && g.hy) {
            const s = nw / o.w;
            next = { ...next, fontSize: Math.max(4, Math.round((o.fontSize ?? 16) * s * 10) / 10), letterSpacing: (o.letterSpacing ?? 0) * s };
          }
          nh = textHeight(next);
          next.h = nh;
        }
        const lx = (g.hx * (nw - o.w)) / 2;
        const ly = (g.hy * (nh - o.h)) / 2;
        const cx = o.x + o.w / 2 + lx * cos - ly * sin;
        const cy = o.y + o.h / 2 + lx * sin + ly * cos;
        next.x = Math.round((cx - nw / 2) * 10) / 10;
        next.y = Math.round((cy - nh / 2) * 10) / 10;
        next.w = Math.round(nw * 10) / 10;
        onLive({ ...g.snap, elements: g.snap.elements.map((el) => (el.id === o.id ? next : el)) });
      } else if (g.mode === "rotate") {
        const o = g.snap.elements.find((x) => x.id === g.id)!;
        const p = toPage(e.clientX, e.clientY);
        let a = (Math.atan2(p.y - (o.y + o.h / 2), p.x - (o.x + o.w / 2)) * 180) / Math.PI + 90;
        if (e.shiftKey) a = Math.round(a / 15) * 15;
        else {
          const near = Math.round(a / 45) * 45;
          if (Math.abs(a - near) < 4) a = near;
        }
        a = ((a + 540) % 360) - 180;
        onLive({ ...g.snap, elements: g.snap.elements.map((el) => (el.id === o.id ? { ...el, rotation: Math.round(a * 10) / 10 } : el)) });
      } else if (g.mode === "marquee") {
        const a = toPage(g.sx, g.sy);
        const b = toPage(e.clientX, e.clientY);
        const box = { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y) };
        setMarquee(box);
        const hit = live.current.canvas.elements
          .filter((el) => !el.hidden && el.x < box.x + box.w && el.x + el.w > box.x && el.y < box.y + box.h && el.y + el.h > box.y)
          .map((el) => el.id);
        onSelect(g.additive ? [...new Set([...g.base, ...hit])] : hit);
      }
    };
    const up = () => {
      const g = gesture.current;
      gesture.current = null;
      setGuides({ v: [], h: [] });
      setMarquee(null);
      if (g && g.mode !== "marquee") onEnd();
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
  }, [W, H, onLive, onEnd, onSelect]);

  const startMove = (e: React.PointerEvent, el: CanvasElement) => {
    e.stopPropagation();
    if (editingId === el.id) return;
    if (editingId) onStopEditing();
    let ids = selected;
    if (e.shiftKey) {
      ids = selected.includes(el.id) ? selected.filter((x) => x !== el.id) : [...selected, el.id];
      onSelect(ids);
      return;
    }
    if (!selected.includes(el.id)) {
      ids = [el.id];
      onSelect(ids);
    }
    if (el.locked) return;
    onBegin();
    gesture.current = { mode: "move", sx: e.clientX, sy: e.clientY, snap: canvas, ids, primary: el.id, moved: false };
  };

  const single = selected.length === 1 ? canvas.elements.find((x) => x.id === selected[0]) : null;
  const editing = editingId ? canvas.elements.find((x) => x.id === editingId) : null;
  const designForRender = { ...DEFAULT_DESIGN, canvas: editingId ? { ...canvas, elements: canvas.elements.filter((x) => x.id !== editingId) } : canvas };
  const hs = 9 / zoom;

  return (
    <div
      className="relative flex-1 overflow-auto bg-slate-100 [background-image:radial-gradient(#cbd5e1_1px,transparent_1px)] [background-size:20px_20px]"
      onPointerDown={(e) => {
        if (e.target !== e.currentTarget && !(e.target as HTMLElement).dataset.bg) return;
        if (editingId) onStopEditing();
        gesture.current = { mode: "marquee", sx: e.clientX, sy: e.clientY, additive: e.shiftKey, base: e.shiftKey ? selected : [] };
        if (!e.shiftKey) onSelect([]);
      }}
      onWheel={(e) => {
        if (e.ctrlKey || e.metaKey) {
          e.preventDefault();
          onZoom(Math.min(4, Math.max(0.2, zoom * (e.deltaY < 0 ? 1.1 : 0.9))));
        }
      }}
    >
      <div data-bg="1" className="flex min-h-full min-w-full items-center justify-center p-16" style={{ width: W * zoom + 128, height: H * zoom + 128 }}>
        <div className="relative shrink-0 bg-white shadow-[0_8px_40px_rgba(15,23,42,0.18)]" style={{ width: W * zoom, height: H * zoom }}>
          <div
            ref={pageRef}
            className="absolute top-0 left-0 select-none"
            style={{ width: W, height: H, transform: `scale(${zoom})`, transformOrigin: "0 0" }}
            onPointerDown={(e) => {
              if (e.target !== e.currentTarget) return;
              e.stopPropagation();
              if (editingId) onStopEditing();
              gesture.current = { mode: "marquee", sx: e.clientX, sy: e.clientY, additive: e.shiftKey, base: e.shiftKey ? selected : [] };
              if (!e.shiftKey) onSelect([]);
            }}
          >
            <div className="pointer-events-none absolute inset-0 overflow-hidden"><CertificateSvg design={designForRender} data={data} /></div>
            <div className="absolute inset-0 overflow-hidden" onPointerDown={(e) => {
              if (e.target !== e.currentTarget) return;
              e.stopPropagation();
              if (editingId) onStopEditing();
              gesture.current = { mode: "marquee", sx: e.clientX, sy: e.clientY, additive: e.shiftKey, base: e.shiftKey ? selected : [] };
              if (!e.shiftKey) onSelect([]);
            }}>
              {canvas.elements.map((el) =>
                el.hidden ? null : (
                  <div
                    key={el.id}
                    className="group absolute"
                    style={{
                      left: el.x, top: el.y, width: el.w, height: el.h, transform: `rotate(${el.rotation}deg)`, cursor: el.locked ? "default" : "move",
                      pointerEvents: outlineOnly(el) && !selected.includes(el.id) ? "none" : "auto",
                    }}
                    onPointerDown={(e) => startMove(e, el)}
                    onDoubleClick={() => el.type === "text" && !el.locked && onEditText(el.id)}
                  >
                    {outlineOnly(el) && !selected.includes(el.id) && (
                      // unfilled shapes are only grabbable by their outline (like Canva) so the page behind stays clickable
                      <svg className="absolute inset-0 overflow-visible" width="100%" height="100%" style={{ pointerEvents: "none" }}>
                        {el.type === "ellipse" ? (
                          <ellipse cx="50%" cy="50%" rx="50%" ry="50%" fill="none" stroke="transparent" strokeWidth={Math.max(el.strokeWidth ?? 1, 12 / zoom)} style={{ pointerEvents: "stroke", cursor: "move" }} />
                        ) : (
                          <rect x="0" y="0" width="100%" height="100%" rx={el.radius ?? 0} fill="none" stroke="transparent" strokeWidth={Math.max(el.strokeWidth ?? 1, 12 / zoom)} style={{ pointerEvents: "stroke", cursor: "move" }} />
                        )}
                      </svg>
                    )}
                    {!selected.includes(el.id) && <div className="pointer-events-none absolute inset-0 opacity-0 outline-[#1d55e0] group-hover:opacity-100" style={{ outlineWidth: 1.5 / zoom, outlineStyle: "solid" }} />}
                  </div>
                ),
              )}
            </div>

            {/* selection outlines */}
            {selected.map((id) => {
              const el = canvas.elements.find((x) => x.id === id);
              if (!el || el.hidden) return null;
              return (
                <div key={`sel-${id}`} className="pointer-events-none absolute" style={{ left: el.x, top: el.y, width: el.w, height: el.h, transform: `rotate(${el.rotation}deg)`, outline: `${2 / zoom}px solid #1d55e0` }}>
                  {el.locked && <Lock className="absolute -top-1 -right-1 text-[#1d55e0]" style={{ width: 12 / zoom, height: 12 / zoom, transform: "translate(100%,-100%)" }} />}
                </div>
              );
            })}

            {/* handles for single selection */}
            {single && !single.locked && !single.hidden && editingId !== single.id && (
              <div className="pointer-events-none absolute" style={{ left: single.x, top: single.y, width: single.w, height: single.h, transform: `rotate(${single.rotation}deg)` }}>
                {handlesFor(single).map((h) => (
                  <div
                    key={h.h}
                    className="pointer-events-auto absolute rounded-full border-[#1d55e0] bg-white shadow"
                    style={{
                      width: h.sx && h.sy ? hs : h.sx ? hs * 0.6 : hs * 1.8, height: h.sx && h.sy ? hs : h.sy ? hs * 0.6 : hs * 1.8, borderWidth: 1.2 / zoom,
                      left: `calc(${(h.sx + 1) * 50}% - ${(h.sx && h.sy ? hs : h.sx ? hs * 0.6 : hs * 1.8) / 2}px)`,
                      top: `calc(${(h.sy + 1) * 50}% - ${(h.sx && h.sy ? hs : h.sy ? hs * 0.6 : hs * 1.8) / 2}px)`, cursor: h.cursor,
                    }}
                    onPointerDown={(e) => {
                      e.stopPropagation();
                      onBegin();
                      gesture.current = { mode: "resize", sx: e.clientX, sy: e.clientY, snap: canvas, id: single.id, hx: h.sx, hy: h.sy };
                    }}
                  />
                ))}
                <div
                  className="pointer-events-auto absolute flex items-center justify-center rounded-full border border-slate-200 bg-white text-slate-700 shadow"
                  style={{ width: hs * 2.4, height: hs * 2.4, left: `calc(50% - ${hs * 1.2}px)`, bottom: `calc(100% + ${16 / zoom}px)`, cursor: "grab" }}
                  title={tr("Rotate (Shift = 15° steps)")}
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    onBegin();
                    gesture.current = { mode: "rotate", snap: canvas, id: single.id };
                  }}
                >
                  <RotateCw style={{ width: hs * 1.3, height: hs * 1.3 }} />
                </div>
              </div>
            )}

            {/* inline text editing */}
            {editing && (
              <div className="absolute" style={{ left: editing.x, top: editing.y, width: editing.w, transform: `rotate(${editing.rotation}deg)`, outline: `${2 / zoom}px dashed #1d55e0` }}>
                <textarea
                  autoFocus
                  value={editing.text ?? ""}
                  onChange={(e) => onTextInput(editing.id, e.target.value)}
                  onPointerDown={(e) => e.stopPropagation()}
                  onKeyDown={(e) => {
                    if (e.key === "Escape") onStopEditing();
                    e.stopPropagation();
                  }}
                  className="block w-full resize-none overflow-hidden border-0 bg-transparent p-0 outline-none"
                  style={{
                    height: editing.h, fontFamily: FONTS[editing.font ?? "sans"].css, fontSize: editing.fontSize, color: editing.color, opacity: editing.opacity,
                    fontWeight: editing.bold ? 700 : 400, fontStyle: editing.italic ? "italic" : "normal", textAlign: editing.align ?? "center",
                    lineHeight: editing.lineHeight ?? 1.25, letterSpacing: editing.letterSpacing ?? 0, textTransform: editing.uppercase ? "uppercase" : "none",
                  }}
                />
              </div>
            )}

            {/* page guides (editor only) */}
            {pageGuides?.grid && (
              <div className="pointer-events-none absolute inset-0" style={{
                backgroundImage: `linear-gradient(rgba(29,85,224,0.13) ${1 / zoom}px, transparent ${1 / zoom}px), linear-gradient(90deg, rgba(29,85,224,0.13) ${1 / zoom}px, transparent ${1 / zoom}px)`,
                backgroundSize: `${pageGuides.gridSize}px ${pageGuides.gridSize}px`,
              }} />
            )}
            {pageGuides?.margins && (
              <div className="pointer-events-none absolute" style={{ left: pageGuides.margin, top: pageGuides.margin, right: pageGuides.margin, bottom: pageGuides.margin, outline: `${1 / zoom}px dashed #ec4899` }} />
            )}
            {pageGuides?.center && (
              <>
                <div className="pointer-events-none absolute top-0 bg-[#ec4899]/60" style={{ left: W / 2, width: 1 / zoom, height: H }} />
                <div className="pointer-events-none absolute left-0 bg-[#ec4899]/60" style={{ top: H / 2, height: 1 / zoom, width: W }} />
              </>
            )}
            {/* smart guides */}
            {guides.v.map((x, i) => <div key={`v${i}`} className="pointer-events-none absolute top-0 bg-[#06b6d4]" style={{ left: x, width: 1 / zoom, height: H }} />)}
            {guides.h.map((y, i) => <div key={`h${i}`} className="pointer-events-none absolute left-0 bg-[#06b6d4]" style={{ top: y, height: 1 / zoom, width: W }} />)}
            {marquee && <div className="pointer-events-none absolute border border-[#1d55e0] bg-[#1d55e0]/10" style={{ left: marquee.x, top: marquee.y, width: marquee.w, height: marquee.h, borderWidth: 1 / zoom }} />}
          </div>
        </div>
      </div>
    </div>
  );
}
