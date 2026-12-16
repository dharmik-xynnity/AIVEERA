"use client";

import { useTr } from "#tr";
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Ban, ChevronDown } from "lucide-react";
import { PALETTE } from "@/lib/certificate/canvas-utils";
import { cn } from "@/lib/utils";

/**
 * Dropdown panel rendered in a portal with fixed positioning, anchored to its trigger.
 * This keeps it visible even when the trigger lives inside a scrolling/clipping container (e.g. the formatting toolbar).
 * It flips above the trigger when there is no room below and is clamped to the viewport horizontally.
 */
const DepthCtx = createContext(0);

export function Popover({ trigger, children, align = "left", width = 260, title }: {
  trigger: (open: boolean) => React.ReactNode;
  children: React.ReactNode | ((close: () => void) => React.ReactNode);
  align?: "left" | "right";
  width?: number;
  title?: string;
}) {
  const depth = useContext(DepthCtx);
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ left: number; top: number; maxHeight: number; up: boolean } | null>(null);
  const anchor = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLDivElement>(null);

  const place = useCallback(() => {
    const el = anchor.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const w = Math.min(width, vw - 16);
    let left = align === "right" ? r.right - w : r.left;
    left = Math.max(8, Math.min(left, vw - w - 8));
    const below = vh - r.bottom - 12;
    const above = r.top - 12;
    const up = below < 260 && above > below;
    setPos({ left, top: up ? r.top - 6 : r.bottom + 6, maxHeight: Math.max(160, (up ? above : below) - 8), up });
  }, [align, width]);

  useLayoutEffect(() => {
    if (open) place();
  }, [open, place]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (anchor.current?.contains(t) || panel.current?.contains(t)) return;
      // a nested popover (e.g. a colour picker inside an effects panel) renders in its own portal — keep this one open
      const owner = t instanceof Element ? (t.closest("[data-popover-panel]") as HTMLElement | null) : null;
      if (owner && Number(owner.dataset.depth ?? 0) > depth + 1) return;
      setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation(); // close only the dropdown, not the editor selection
      setOpen(false);
    };
    const onMove = () => place();
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    window.addEventListener("resize", onMove);
    window.addEventListener("scroll", onMove, true);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("resize", onMove);
      window.removeEventListener("scroll", onMove, true);
    };
  }, [open, place, depth]);

  return (
    <div className="relative shrink-0" ref={anchor}>
      <div onClick={() => setOpen((o) => !o)}>{trigger(open)}</div>
      {open && pos && typeof document !== "undefined" &&
        createPortal(
          <div
            ref={panel}
            role="dialog"
            data-popover-panel=""
            data-depth={depth + 1}
            className="fixed z-[200] overflow-y-auto rounded-xl border border-slate-200 bg-white p-3 text-slate-800 shadow-2xl"
            style={{ left: pos.left, top: pos.top, width: Math.min(width, window.innerWidth - 16), maxHeight: pos.maxHeight, transform: pos.up ? "translateY(-100%)" : undefined }}
            onKeyDown={(e) => e.stopPropagation()}
          >
            {title && <p className="mb-2 text-xs font-semibold text-slate-500 uppercase">{title}</p>}
            <DepthCtx.Provider value={depth + 1}>{typeof children === "function" ? children(() => setOpen(false)) : children}</DepthCtx.Provider>
          </div>,
          document.body,
        )}
    </div>
  );
}

export function ToolBtn({ active, onClick, title, children, disabled, className }: { active?: boolean; onClick?: () => void; title: string; children: React.ReactNode; disabled?: boolean; className?: string }) {
  return (
    <button type="button" title={title} aria-label={title} disabled={disabled} onClick={onClick}
      className={cn("inline-flex h-9 min-w-9 items-center justify-center gap-1 rounded-md px-2 text-sm text-slate-700 transition hover:bg-slate-100 disabled:opacity-40", active && "bg-[#1d55e0]/10 text-[#1d4ed8]", className)}>
      {children}
    </button>
  );
}

function Swatches({ colors, value, onPick }: { colors: string[]; value: string | null | undefined; onPick: (c: string) => void }) {
  return (
    <div className="grid grid-cols-8 gap-1.5">
      {colors.map((c) => (
        <button key={c} type="button" onClick={() => onPick(c)} title={c}
          className={cn("h-6 w-6 rounded-md ring-1 ring-slate-900/10 transition hover:scale-110", value?.toLowerCase() === c.toLowerCase() && "ring-2 ring-[#1d55e0] ring-offset-1")}
          style={{ background: c }} />
      ))}
    </div>
  );
}

export function ColorPicker({ value, onChange, docColors, brandColors, allowNone, title, icon }: {
  value: string | null | undefined;
  onChange: (c: string | null) => void;
  docColors: string[];
  brandColors: string[];
  allowNone?: boolean;
  title: string;
  icon?: React.ReactNode;
}) {
  const tr = useTr();
  const [hex, setHex] = useState(value ?? "");
  useEffect(() => setHex(value ?? ""), [value]);
  return (
    <Popover
      width={280}
      trigger={() => (
        <button type="button" title={title} className="flex h-9 items-center gap-1 rounded-md px-1.5 hover:bg-slate-100">
          {icon ?? null}
          <span className="h-6 w-6 rounded-md ring-1 ring-slate-900/15" style={{ background: value ?? "repeating-conic-gradient(#e2e8f0 0 25%, #fff 0 50%) 0 0/8px 8px" }} />
        </button>
      )}
    >
      <div className="space-y-3">
        <p className="text-xs font-semibold text-slate-800">{title}</p>
        <div className="flex items-center gap-2">
          <input type="color" value={value && /^#[0-9a-f]{6}$/i.test(value) ? value : "#000000"} onChange={(e) => onChange(e.target.value)} className="h-8 w-10 cursor-pointer rounded border border-slate-200" />
          <input value={hex} onChange={(e) => { setHex(e.target.value); if (/^#[0-9a-f]{6}$/i.test(e.target.value)) onChange(e.target.value); }} className="input mono h-8 py-1 text-xs" placeholder="#000000" />
          {allowNone && <button type="button" title={tr("No color")} onClick={() => onChange(null)} className="flex h-8 w-8 shrink-0 items-center justify-center rounded border border-slate-200 text-slate-400 hover:text-red-500"><Ban className="h-4 w-4" /></button>}
        </div>
        {docColors.length > 0 && (<div><p className="mb-1.5 text-[11px] font-medium text-slate-500">{tr("Document colors")}</p><Swatches colors={docColors} value={value} onPick={onChange} /></div>)}
        {brandColors.length > 0 && (<div><p className="mb-1.5 text-[11px] font-medium text-slate-500">{tr("Brand kit")}</p><Swatches colors={brandColors} value={value} onPick={onChange} /></div>)}
        <div><p className="mb-1.5 text-[11px] font-medium text-slate-500">{tr("Default colors")}</p><Swatches colors={PALETTE} value={value} onPick={onChange} /></div>
      </div>
    </Popover>
  );
}

export function NumberField({ label, value, onChange, step = 1, min, max, suffix, className }: {
  label?: string; value: number; onChange: (v: number) => void; step?: number; min?: number; max?: number; suffix?: string; className?: string;
}) {
  const [v, setV] = useState(String(value));
  useEffect(() => setV(String(Math.round(value * 10) / 10)), [value]);
  const commit = (s: string) => {
    let n = Number(s);
    if (!Number.isFinite(n)) return setV(String(value));
    if (min !== undefined) n = Math.max(min, n);
    if (max !== undefined) n = Math.min(max, n);
    onChange(n);
  };
  return (
    <label className={cn("flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-2", className)}>
      {label && <span className="text-[11px] font-medium text-slate-400">{label}</span>}
      <input value={v} onChange={(e) => setV(e.target.value)} onBlur={(e) => commit(e.target.value)} onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Enter") commit((e.target as HTMLInputElement).value);
        if (e.key === "ArrowUp" || e.key === "ArrowDown") { e.preventDefault(); commit(String(value + (e.key === "ArrowUp" ? step : -step) * (e.shiftKey ? 10 : 1))); }
      }} className="h-8 w-full min-w-0 border-0 bg-transparent p-0 text-sm text-slate-800 outline-none" />
      {suffix && <span className="text-[11px] text-slate-400">{suffix}</span>}
    </label>
  );
}

export function Slider({ label, value, min, max, step, onChange, format }: { label: string; value: number; min: number; max: number; step: number; onChange: (v: number) => void; format?: (v: number) => string }) {
  return (
    <div>
      <div className="mb-1 flex justify-between text-xs"><span className="font-medium text-slate-600">{label}</span><span className="text-slate-500">{format ? format(value) : value}</span></div>
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} className="w-full accent-[#1d55e0]" />
    </div>
  );
}

export function Dropdown({ label, children, width = 220, title }: { label: React.ReactNode; children: (close: () => void) => React.ReactNode; width?: number; title: string }) {
  return (
    <Popover width={width} trigger={() => (
      <button type="button" title={title} className="flex h-9 items-center gap-1 rounded-md border border-slate-200 px-2.5 text-sm hover:bg-slate-50">{label}<ChevronDown className="h-3.5 w-3.5 text-slate-400" /></button>
    )}>
      {(close) => children(close)}
    </Popover>
  );
}
