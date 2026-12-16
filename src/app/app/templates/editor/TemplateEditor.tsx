"use client";

import { useTr } from "#tr";
import Link from "next/link";
import { confirmDialog } from "@/components/ui/dialogs";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlignCenter, AlignLeft, AlignRight, Bold, Braces, CaseUpper, Check, ChevronRight, Circle, Copy, Eye, EyeOff, Image as ImageIcon,
  Italic, Keyboard, Layers, LayoutTemplate, Loader2, Lock, LockOpen, Maximize, Minus, MoveHorizontal, PaintBucket, PenLine, Plus, QrCode, Redo2, Save, Search,
  Maximize2, Minimize2, Sparkles, PanelLeftClose, PanelLeftOpen, PanelRightClose, PanelRightOpen, Shapes, Square, Stamp, Trash2, Type, Undo2, Upload,
} from "lucide-react";
import { TemplateThumb } from "@/components/certificate/TemplateThumb";
import { Modal } from "@/components/ui/client";
import { BrandMark } from "@/components/ui";
import { FONTS, FONT_KEYS } from "@/lib/certificate/fonts";
import { DYNAMIC_FIELDS, ELEMENT_LABELS, PAGE_SIZES, SAMPLE_DATA, documentColors, elementLabel, makeElement, textHeight, uid } from "@/lib/certificate/canvas-utils";
import { rasterizeVector } from "@/lib/certificate/library-art";
import { blankCanvas } from "@/lib/certificate/canvas-core";
import { PAGE_FORMAT_GROUPS, pageFormat, type LibraryItem } from "@/lib/certificate/library-types";
import type { RenderData } from "@/lib/certificate/layout";
import type { CanvasDesign, CanvasElement, CanvasElementType, TemplateDesign } from "@/lib/types";
import { cn } from "@/lib/utils";
import { saveDesignAction } from "../actions";
import { ColorPicker, Dropdown, NumberField, Popover, Slider, ToolBtn } from "./controls";
import { ElementsPanel } from "./ElementsPanel";
import { Inspector, readiness } from "./Inspector";
import { BendControl, ShadowControl } from "./TextEffects";
import { TextPanel } from "./TextPanel";
import { DEFAULT_GUIDES, PagePanel, type PageGuides } from "./PagePanel";
import { Stage } from "./Stage";
import { AiPanel } from "./AiPanel";

type Panel = "ai" | "design" | "elements" | "text" | "fields" | "uploads" | "background" | "layers";
const PANELS: { key: Panel; label: string; icon: typeof Layers; title: string; sub: string }[] = [
  { key: "design", label: "Templates", icon: LayoutTemplate, title: "Templates", sub: "Start from a professionally designed layout." },
  { key: "elements", label: "Elements", icon: Shapes, title: "Elements", sub: "Shapes, frames and certificate components." },
  { key: "text", label: "Text", icon: Type, title: "Text", sub: "Headings, body copy and certificate type styles." },
  { key: "fields", label: "Fields", icon: Braces, title: "Dynamic fields", sub: "Filled with each recipient's data at issuance." },
  { key: "uploads", label: "Media", icon: Upload, title: "Media library", sub: "Signatures, partner logos and imagery." },
  { key: "background", label: "Page", icon: PaintBucket, title: "Page setup", sub: "Size, orientation, backgrounds, patterns and guides." },
  { key: "layers", label: "Layers", icon: Layers, title: "Layers", sub: "Order, visibility and locking." },
];
const AI_PANEL: (typeof PANELS)[number] = { key: "ai", label: "AI", icon: Sparkles, title: "AI design assistant", sub: "Describe the certificate you want; refine it in plain language." };
const TEXT_KEYS: (keyof CanvasElement)[] = ["text", "font", "fontSize", "bold", "italic", "letterSpacing", "lineHeight", "uppercase", "w", "autoFit", "curve"];
const SHORTCUTS: [string, string][] = [
  ["Ctrl + S", "Save template"], ["Ctrl + Z / Ctrl + Y", "Undo / redo"], ["Ctrl + C / Ctrl + V", "Copy / paste"], ["Ctrl + D", "Duplicate"],
  ["Ctrl + A", "Select all"], ["Delete", "Delete selection"], ["Arrow keys", "Nudge 1 pt (Shift = 10 pt)"], ["Enter / double-click", "Edit text"],
  ["Esc", "Deselect / stop editing"], ["Shift + click", "Add to selection"], ["Drag on page", "Marquee select"], ["Shift while resizing", "Keep proportions"],
  ["Shift while rotating", "Snap to 15°"], ["Alt while dragging", "Disable smart guides"], ["Ctrl + mouse wheel", "Zoom"],
  ["Ctrl + [", "Collapse / expand side panel"], ["Ctrl + ]", "Collapse / expand Inspector"], ["Ctrl + \\", "Focus mode (hide both panels)"],
];

function readImage(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    if (!/image\/(png|jpe?g)/.test(file.type)) return reject(new Error("Use PNG or JPEG images"));
    if (file.size > 1_500_000) return reject(new Error("Image must be under 1.5 MB"));
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(new Error("Could not read file"));
    r.readAsDataURL(file);
  });
}
function imageSize(src: string): Promise<{ w: number; h: number }> {
  return new Promise((res) => {
    const img = new window.Image();
    img.onload = () => res({ w: img.naturalWidth, h: img.naturalHeight });
    img.onerror = () => res({ w: 300, h: 200 });
    img.src = src;
  });
}

const tile = "rounded-lg border border-slate-200 bg-white transition hover:border-brand-300 hover:shadow-sm";

export type PlatformSaveHandler = (p: { id?: string; name: string; type: string; description: string; canvas: CanvasDesign }) => Promise<{ ok?: boolean; id?: string; error?: string }>;

export function TemplateEditor({ initial, initialCanvas, categories, org, advanced, library, ai = false, aiImport = false, aiTranslate = false, signatories, saveHandler, backHref = "/app/templates", backLabel = "Templates", editBase = "/app/templates", badge }: {
  initial: { id?: string; name: string; type: string; description: string; design: TemplateDesign };
  initialCanvas: CanvasDesign;
  categories: { slug: string; name: string }[];
  org: { name: string; logo: string | null; brand: string[] };
  advanced: boolean;
  /** platform template library designs shown in the Templates panel */
  library: LibraryItem[];
  /** show the AI design assistant (configured by the platform administrator) */
  ai?: boolean;
  /** show "Import a design" in the AI panel */
  aiImport?: boolean;
  /** show "Translate design" in the AI panel */
  aiTranslate?: boolean;
  /** the organization's signatories, for signature slots (AV-77); absent in the platform library editor */
  signatories?: { id: string; name: string; designation: string; active: boolean }[];
  /** platform mode: save to the template library instead of the organization */
  saveHandler?: PlatformSaveHandler;
  backHref?: string;
  backLabel?: string;
  /** base path of the edit page; the saved id is appended after creation */
  editBase?: string;
  /** label shown next to the name, e.g. "Platform library" */
  badge?: string;
}) {
  const tr = useTr();
  const router = useRouter();
  const [hist, setHist] = useState({ past: [] as CanvasDesign[], present: initialCanvas, future: [] as CanvasDesign[] });
  const canvas = hist.present;
  const [selected, setSelected] = useState<string[]>([]);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [panel, setPanel] = useState<Panel>(initial.id ? "elements" : ai || aiImport ? "ai" : "design");
  const anyAi = ai || aiImport || aiTranslate;
  const panels = useMemo(() => (anyAi ? [AI_PANEL, ...PANELS] : PANELS), [anyAi]);
  // side panel (left) and Inspector (right) can be collapsed to give the canvas more room; remembered per browser
  const [asideOpen, setAsideOpen] = useState(true);
  const [inspectorOpen, setInspectorOpen] = useState(true);
  useEffect(() => {
    try {
      const v = JSON.parse(localStorage.getItem("aiveera.studio.panels") ?? localStorage.getItem("aivira.studio.panels") ?? "null") as { aside?: boolean; inspector?: boolean } | null;
      if (v) { setAsideOpen(v.aside !== false); setInspectorOpen(v.inspector !== false); }
    } catch { /* storage unavailable */ }
  }, []);
  useEffect(() => {
    try { localStorage.setItem("aiveera.studio.panels", JSON.stringify({ aside: asideOpen, inspector: inspectorOpen })); } catch { /* storage unavailable */ }
  }, [asideOpen, inspectorOpen]);
  const focusMode = !asideOpen && !inspectorOpen;
  const toggleFocus = () => { const next = !focusMode; setAsideOpen(!next); setInspectorOpen(!next); };
  const [zoom, setZoom] = useState(0.8);
  const [guides, setGuides] = useState<PageGuides>(DEFAULT_GUIDES);
  const [starterCat, setStarterCat] = useState("All");
  const [libQuery, setLibQuery] = useState("");
  const [libSize, setLibSize] = useState("");
  const libraryCategories = useMemo(() => {
    const order = ["Awards", "Classic", "Modern", "Corporate", "Academic", "Events", "Minimal", "Music", "Dance", "Sports", "Athletics", "Swimming", "Cultural", "Training", "Internship", "Workshops", "Membership", "Workplace", "Volunteering"];
    return [...new Set(library.map((t) => t.category))].sort((a, b) => (order.indexOf(a) + 1 || 99) - (order.indexOf(b) + 1 || 99) || a.localeCompare(b));
  }, [library]);
  const visibleLibrary = useMemo(() => {
    const q = libQuery.trim().toLowerCase();
    return library.filter((t) => (starterCat === "All" || t.category === starterCat) && (!libSize || pageFormat(t.canvas.width, t.canvas.height) === libSize) && (!q || `${t.name} ${t.category} ${t.description}`.toLowerCase().includes(q)));
  }, [library, starterCat, libQuery, libSize]);
  const librarySizes = useMemo(() => PAGE_FORMAT_GROUPS.filter((g) => library.some((t) => pageFormat(t.canvas.width, t.canvas.height) === g)), [library]);
  const [showRaw, setShowRaw] = useState(false);
  const [showShortcuts, setShowShortcuts] = useState(false);
  const [fieldQuery, setFieldQuery] = useState("");
  const [meta, setMeta] = useState({ id: initial.id, name: initial.name || "Untitled certificate", type: initial.type, description: initial.description });
  // what was last saved: undoing back to it restores the same objects, so "unsaved changes" clears again
  const [saved, setSaved] = useState({ canvas: initialCanvas, name: initial.name || "Untitled certificate", type: initial.type, description: initial.description });
  const dirty = hist.present !== saved.canvas || meta.name !== saved.name || meta.type !== saved.type || meta.description !== saved.description;
  const [saving, setSaving] = useState(false);
  const [savedAt, setSavedAt] = useState<Date | null>(null);
  const [toast, setToast] = useState<{ ok: boolean; text: string } | null>(null);
  const [uploads, setUploads] = useState<string[]>(() => [...new Set(initialCanvas.elements.filter((e) => e.type === "image" && e.src).map((e) => e.src!))]);
  const gestureSnap = useRef<CanvasDesign | null>(null);
  const clipboard = useRef<CanvasElement[]>([]);
  const coalesce = useRef<{ key: string; t: number } | null>(null);
  const stageWrap = useRef<HTMLDivElement>(null);

  // signature slots show their signatory's name and designation (AV-77)
  const slotSignatures = useMemo(() => {
    const out: NonNullable<RenderData["signatures"]> = {};
    for (const el of canvas.elements) {
      const who = el.type === "signature" && el.signatoryId ? signatories?.find((s) => s.id === el.signatoryId) : null;
      if (who) out[el.id] = { name: who.name, designation: who.designation, image: null };
    }
    return out;
  }, [canvas.elements, signatories]);
  const data = useMemo<RenderData>(() => ({ ...SAMPLE_DATA, organizationName: org.name, organizationLogo: org.logo, rawPlaceholders: showRaw, signatures: slotSignatures, signatureHints: true }), [org, showRaw, slotSignatures]);
  const docColors = useMemo(() => documentColors(canvas), [canvas]);
  const checks = useMemo(() => readiness(canvas), [canvas]);
  const sel = canvas.elements.filter((e) => selected.includes(e.id));
  const single = sel.length === 1 ? sel[0] : null;

  // ---------------- history ----------------
  const commit = useCallback((next: CanvasDesign, key?: string) => {
    setHist((h) => {
      const now = Date.now();
      if (key && coalesce.current?.key === key && now - coalesce.current.t < 900) {
        coalesce.current.t = now;
        return { ...h, present: next };
      }
      coalesce.current = key ? { key, t: now } : null;
      return { past: [...h.past.slice(-80), h.present], present: next, future: [] };
    });
  }, []);
  const live = useCallback((next: CanvasDesign) => setHist((h) => ({ ...h, present: next })), []);
  const begin = useCallback(() => {
    setHist((h) => {
      gestureSnap.current = h.present;
      return h;
    });
  }, []);
  const end = useCallback(() => {
    const snap = gestureSnap.current;
    gestureSnap.current = null;
    setHist((h) => (snap && snap !== h.present ? { past: [...h.past.slice(-80), snap], present: h.present, future: [] } : h));
  }, []);
  const undo = () => setHist((h) => (h.past.length ? { past: h.past.slice(0, -1), present: h.past[h.past.length - 1], future: [h.present, ...h.future] } : h));
  const redo = () => setHist((h) => (h.future.length ? { past: [...h.past, h.present], present: h.future[0], future: h.future.slice(1) } : h));

  // ---------------- element operations ----------------
  const patchEls = (ids: string[], patch: Partial<CanvasElement> | ((e: CanvasElement) => Partial<CanvasElement>), key?: string) => {
    commit(
      {
        ...canvas,
        elements: canvas.elements.map((e) => {
          if (!ids.includes(e.id)) return e;
          const p = typeof patch === "function" ? patch(e) : patch;
          const n = { ...e, ...p };
          if (n.type === "text" && TEXT_KEYS.some((k) => k in p)) n.h = textHeight(n);
          return n;
        }),
      },
      key,
    );
  };
  const patchSel = (patch: Partial<CanvasElement> | ((e: CanvasElement) => Partial<CanvasElement>), key?: string) => patchEls(selected, patch, key);
  const addElements = (els: CanvasElement[]) => {
    commit({ ...canvas, elements: [...canvas.elements, ...els] });
    setSelected(els.map((e) => e.id));
  };
  const add = (type: CanvasElementType, props: Partial<CanvasElement> = {}) => addElements([makeElement(type, canvas, props)]);
  const del = () => {
    if (!selected.length) return;
    commit({ ...canvas, elements: canvas.elements.filter((e) => !selected.includes(e.id) || e.locked) });
    setSelected([]);
  };
  const duplicate = (els = sel) => addElements(els.map((e) => ({ ...structuredClone(e), id: uid(), x: e.x + 16, y: e.y + 16, locked: false })));
  const reorder = (mode: "up" | "down" | "top" | "bottom") => {
    const els = [...canvas.elements];
    const ids = new Set(selected);
    if (mode === "top") return commit({ ...canvas, elements: [...els.filter((e) => !ids.has(e.id)), ...els.filter((e) => ids.has(e.id))] });
    if (mode === "bottom") return commit({ ...canvas, elements: [...els.filter((e) => ids.has(e.id)), ...els.filter((e) => !ids.has(e.id))] });
    const order = mode === "up" ? [...els.keys()].reverse() : [...els.keys()];
    for (const i of order) {
      const j = mode === "up" ? i + 1 : i - 1;
      if (ids.has(els[i].id) && j >= 0 && j < els.length && !ids.has(els[j].id)) [els[i], els[j]] = [els[j], els[i]];
    }
    commit({ ...canvas, elements: els });
  };
  const align = (dir: "left" | "hcenter" | "right" | "top" | "vcenter" | "bottom") => {
    const box = sel.length > 1
      ? { x: Math.min(...sel.map((e) => e.x)), y: Math.min(...sel.map((e) => e.y)), r: Math.max(...sel.map((e) => e.x + e.w)), b: Math.max(...sel.map((e) => e.y + e.h)) }
      : { x: 0, y: 0, r: canvas.width, b: canvas.height };
    patchSel((e) => {
      switch (dir) {
        case "left": return { x: box.x };
        case "hcenter": return { x: (box.x + box.r) / 2 - e.w / 2 };
        case "right": return { x: box.r - e.w };
        case "top": return { y: box.y };
        case "vcenter": return { y: (box.y + box.b) / 2 - e.h / 2 };
        case "bottom": return { y: box.b - e.h };
      }
    });
  };
  const insertField = (token: string) => {
    const target = editingId ? canvas.elements.find((e) => e.id === editingId) : single?.type === "text" ? single : null;
    if (target) patchEls([target.id], { text: `${target.text ?? ""}${target.text ? " " : ""}${token}` });
    else add("text", { text: token, font: "playfair", fontSize: 26, color: "#1f2937" });
  };
  const addImage = async (src: string) => {
    const { w, h } = await imageSize(src);
    const s = Math.min(1, 300 / w, 220 / h);
    add("image", { src, w: w * s, h: h * s, x: (canvas.width - w * s) / 2, y: (canvas.height - h * s) / 2 });
  };
  const flash = (ok: boolean, text: string) => {
    setToast({ ok, text });
    setTimeout(() => setToast(null), 2800);
  };
  const upload = async (f: File | undefined, asBackground = false) => {
    if (!f) return;
    try {
      const src = await readImage(f);
      setUploads((u) => [src, ...u]);
      if (asBackground) commit({ ...canvas, backgroundImage: src });
      else await addImage(src);
    } catch (e) {
      flash(false, (e as Error).message);
    }
  };

  // ---------------- save ----------------
  const save = useCallback(async () => {
    if (saving) return;
    if (meta.name.trim().length < 2) return flash(false, "Give your template a name first.");
    setSaving(true);
    const savedCanvas = hist.present;
    const savedMeta = { name: meta.name, type: meta.type, description: meta.description };
    const res = saveHandler
      ? await saveHandler({ id: meta.id, name: meta.name.trim(), type: meta.type, description: meta.description, canvas: hist.present })
      : await saveDesignAction({ id: meta.id, name: meta.name.trim(), type: meta.type, description: meta.description, design: { ...initial.design, canvas: hist.present } });
    setSaving(false);
    if (res.error) return flash(false, res.error);
    setSaved({ canvas: savedCanvas, ...savedMeta });
    setSavedAt(new Date());
    flash(true, "Template saved — new certificates will use this design");
    if (!meta.id && res.id) {
      setMeta((m) => ({ ...m, id: res.id }));
      router.replace(`${editBase}/${res.id}`);
    }
  }, [saving, meta, initial.design, hist.present, router, saveHandler, editBase]);

  // ---------------- zoom to fit ----------------
  const fit = useCallback(() => {
    const el = stageWrap.current;
    if (!el) return;
    const z = Math.min((el.clientWidth - 128) / canvas.width, (el.clientHeight - 128) / canvas.height);
    setZoom(Math.max(0.2, Math.min(2, Math.floor(z * 100) / 100)));
  }, [canvas.width, canvas.height]);
  useEffect(() => {
    fit();
    const ro = new ResizeObserver(() => fit());
    if (stageWrap.current) ro.observe(stageWrap.current);
    return () => ro.disconnect();
  }, [fit]);

  // ---------------- keyboard ----------------
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      const typing = t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable);
      const mod = e.ctrlKey || e.metaKey;
      const k = e.key.toLowerCase();
      if (mod && k === "s") { e.preventDefault(); save(); return; }
      if (mod && e.key === "[") { e.preventDefault(); setAsideOpen((o) => !o); return; }
      if (mod && e.key === "]") { e.preventDefault(); setInspectorOpen((o) => !o); return; }
      if (mod && e.key === "\\") { e.preventDefault(); toggleFocus(); return; }
      if (typing) return;
      if (mod && k === "z") { e.preventDefault(); if (e.shiftKey) redo(); else undo(); return; }
      if (mod && k === "y") { e.preventDefault(); redo(); return; }
      if (mod && k === "d") { e.preventDefault(); duplicate(); return; }
      if (mod && k === "c") { clipboard.current = structuredClone(sel); return; }
      if (mod && k === "v") { if (clipboard.current.length) duplicate(clipboard.current); return; }
      if (mod && k === "a") { e.preventDefault(); setSelected(canvas.elements.filter((x) => !x.hidden).map((x) => x.id)); return; }
      if (e.key === "?") { setShowShortcuts(true); return; }
      if (e.key === "Delete" || e.key === "Backspace") { e.preventDefault(); del(); return; }
      if (e.key === "Escape") { setSelected([]); setEditingId(null); return; }
      if (e.key === "Enter" && single?.type === "text") { e.preventDefault(); begin(); setEditingId(single.id); return; }
      const arrows: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
      if (arrows[e.key] && selected.length) {
        e.preventDefault();
        const s = e.shiftKey ? 10 : 1;
        patchSel((el) => (el.locked ? {} : { x: el.x + arrows[e.key][0] * s, y: el.y + arrows[e.key][1] * s }), "nudge");
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => { if (dirty) { e.preventDefault(); e.returnValue = ""; } };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  const colorProps = { docColors, brandColors: org.brand };
  const textSel = single?.type === "text" ? single : null;
  const panelDef = panels.find((p) => p.key === panel);
  const passed = checks.filter((c) => c.ok).length;
  const divider = <span className="mx-1.5 h-6 w-px shrink-0 bg-slate-200" />;

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-slate-100 text-slate-800">
      {/* ===================== Header ===================== */}
      <header className="flex h-14 shrink-0 items-center gap-3 border-b border-slate-200 bg-white px-4">
        <Link href={backHref} onClick={async (e) => {
          if (!dirty) return;
          e.preventDefault();
          if (await confirmDialog({ title: tr("Leave the editor?"), message: tr("You have unsaved changes that will be lost."), confirmLabel: tr("Leave without saving"), danger: true })) router.push(backHref);
        }} className="flex items-center gap-2" title={tr("Back to {0}", backLabel.toLowerCase())}>
          <BrandMark size={28} />
          <span className="text-sm font-semibold whitespace-nowrap text-slate-900">{tr("AIVEERA {0}", <span className="font-normal text-slate-400">{tr("Studio")}</span>)}</span>
        </Link>
        <nav className="flex min-w-0 items-center gap-1 text-sm">
          <ChevronRight className="h-4 w-4 text-slate-300" />
          <Link href={backHref} className="whitespace-nowrap text-slate-500 hover:text-slate-900">{backLabel}</Link>
          <ChevronRight className="h-4 w-4 text-slate-300" />
          <input value={meta.name} onChange={(e) => { setMeta({ ...meta, name: e.target.value }); }} aria-label={tr("Template name")}
            className="w-56 min-w-0 rounded-md border border-transparent px-2 py-1 font-semibold text-slate-900 hover:border-slate-200 focus:border-brand-400 focus:ring-2 focus:ring-brand-500/15 focus:outline-none" />
          {badge && <span className="shrink-0 rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-semibold whitespace-nowrap text-amber-800">{badge}</span>}
          <select value={meta.type} onChange={(e) => { setMeta({ ...meta, type: e.target.value }); }} aria-label={tr("Certificate type")} className="rounded-md border border-slate-200 bg-slate-50 px-2 py-1 text-xs text-slate-600 focus:outline-none">
            {categories.map((c) => <option key={c.slug} value={c.slug}>{tr(c.name)}</option>)}
          </select>
        </nav>

        <div className="ml-auto flex items-center gap-1">
          <ToolBtn title={tr("Undo (Ctrl+Z)")} onClick={undo} disabled={!hist.past.length}><Undo2 className="h-4 w-4" /></ToolBtn>
          <ToolBtn title={tr("Redo (Ctrl+Y)")} onClick={redo} disabled={!hist.future.length}><Redo2 className="h-4 w-4" /></ToolBtn>
          {divider}
          <span className={cn("hidden items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium whitespace-nowrap lg:flex", saving ? "bg-slate-100 text-slate-600" : dirty ? "bg-amber-50 text-amber-700" : "bg-emerald-50 text-emerald-700")}>
            <span className={cn("h-1.5 w-1.5 rounded-full", saving ? "bg-slate-400" : dirty ? "bg-amber-500" : "bg-emerald-500")} />
            {saving ? tr("Saving…") : dirty ? tr("Unsaved changes") : savedAt ? tr("Saved {0}", savedAt.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })) : tr("Saved")}
          </span>
          {divider}
          <div className="flex rounded-lg bg-slate-100 p-0.5 text-xs font-medium whitespace-nowrap" role="group" aria-label={tr("Preview mode")}>
            <button onClick={() => setShowRaw(false)} className={cn("rounded-md px-2.5 py-1.5", !showRaw ? "bg-white text-slate-900 shadow-sm" : "text-slate-500")}>{tr("Sample data")}</button>
            <button onClick={() => setShowRaw(true)} className={cn("rounded-md px-2.5 py-1.5", showRaw ? "bg-white text-slate-900 shadow-sm" : "text-slate-500")}>{tr("Field tags")}</button>
          </div>
          <ToolBtn title={tr("Keyboard shortcuts (?)")} onClick={() => setShowShortcuts(true)}><Keyboard className="h-4 w-4" /></ToolBtn>
          <button onClick={save} disabled={saving} className="btn-primary ml-1 whitespace-nowrap">
            {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}{" "}{tr("Save template")}
          </button>
        </div>
      </header>

      <div className="flex min-h-0 flex-1">
        {/* ===================== Left rail ===================== */}
        <nav className="flex w-[76px] shrink-0 flex-col items-center gap-1 bg-ink py-3">
          {panels.map((p) => (
            <button key={p.key} onClick={() => { if (panel === p.key && asideOpen) setAsideOpen(false); else { setPanel(p.key); setAsideOpen(true); } }}
              title={panel === p.key && asideOpen ? tr("Collapse {0} panel", tr(p.title).toLowerCase()) : tr(p.title)} aria-expanded={panel === p.key && asideOpen}
              className={cn("relative flex w-[64px] flex-col items-center gap-1 rounded-lg py-2.5 text-[11px] font-medium text-slate-400 transition hover:bg-white/5 hover:text-white",
                panel === p.key && (asideOpen ? "bg-brand-600/20 text-white" : "text-slate-200"))}>
              {panel === p.key && !asideOpen && <span className="absolute top-1/2 -left-1.5 h-5 w-1 -translate-y-1/2 rounded-r bg-brand-400" />}
              <p.icon className={cn("h-5 w-5", panel === p.key && "text-brand-300")} />{tr(p.label)}
            </button>
          ))}
          <div className="mt-auto flex flex-col items-center gap-1 border-t border-white/10 pt-2">
            <button onClick={() => setAsideOpen((o) => !o)} title={asideOpen ? tr("Collapse side panel (Ctrl+[)") : tr("Expand side panel (Ctrl+[)")} aria-label={asideOpen ? tr("Collapse side panel") : tr("Expand side panel")}
              className="flex h-9 w-[64px] items-center justify-center rounded-lg text-slate-400 transition hover:bg-white/5 hover:text-white">
              {asideOpen ? <PanelLeftClose className="h-5 w-5" /> : <PanelLeftOpen className="h-5 w-5" />}
            </button>
          </div>
        </nav>

        {/* ===================== Panel ===================== */}
        {panelDef && (<div className={cn("shrink-0 overflow-hidden border-slate-200 bg-white transition-[width] duration-200 ease-out", asideOpen ? "w-[300px] border-r" : "w-0")} aria-hidden={!asideOpen}>
          <aside className="flex h-full w-[300px] flex-col" inert={!asideOpen}>
            <div className="flex items-start justify-between gap-2 border-b border-slate-200 py-3 pr-2 pl-4">
              <div className="min-w-0">
                <h3 className="text-sm font-semibold text-slate-900">{tr(panelDef.title)}</h3>
                <p className="text-xs text-slate-500">{tr(panelDef.sub)}</p>
              </div>
              <button onClick={() => setAsideOpen(false)} title={tr("Collapse panel (Ctrl+[)")} aria-label={tr("Collapse panel")}
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-slate-400 transition hover:bg-slate-100 hover:text-slate-700">
                <PanelLeftClose className="h-4 w-4" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-4">
              {panel === "ai" && anyAi && <AiPanel canvas={canvas} canChat={ai} canImport={aiImport} canTranslate={aiTranslate} apply={(next) => { commit(next); setSelected([]); }} undo={undo} />}
              {panel === "design" && (<div>
                  <div className="mb-2 flex gap-1.5">
                    <div className="relative min-w-0 flex-1">
                      <Search className="pointer-events-none absolute top-1/2 left-2.5 h-4 w-4 -translate-y-1/2 text-slate-400" />
                      <input value={libQuery} onChange={(e) => setLibQuery(e.target.value)} onKeyDown={(e) => e.stopPropagation()} className="input pl-8" placeholder={tr("Search {0} templates", library.length)} aria-label={tr("Search templates")} />
                    </div>
                    <select value={libSize} onChange={(e) => setLibSize(e.target.value)} className="input w-[108px] shrink-0 px-2 text-xs" aria-label={tr("Filter templates by page size")} title={tr("Page size")}>
                      <option value="">{tr("All sizes")}</option>
                      {librarySizes.map((g) => <option key={g} value={g}>{tr(g)}</option>)}
                    </select>
                  </div>
                  <div className="-mx-1 mb-3 flex flex-wrap gap-1" role="group" aria-label={tr("Template categories")}>
                    {["All", ...libraryCategories].map((c) => (
                      <button key={c} onClick={() => setStarterCat(c)}
                        className={cn("rounded-full px-2.5 py-1 text-[11px] font-medium transition", starterCat === c ? "bg-brand-600 text-white" : "bg-slate-100 text-slate-600 hover:bg-slate-200")}>
                        {tr(c)}<span className={cn("ml-1", starterCat === c ? "text-brand-100" : "text-slate-400")}>{c === "All" ? library.length : library.filter((s) => s.category === c).length}</span>
                      </button>
                    ))}
                  </div>
                  {visibleLibrary.length === 0 && <p className="py-6 text-center text-xs text-slate-500">{tr("No templates match your search.")}</p>}
                  <div className="grid grid-cols-2 gap-3">
                    {visibleLibrary.map((s) => (
                      <button key={s.id} className="group text-left" title={s.locked ? tr("Available on the {0} plan", s.minPlanName) : s.name} onClick={async () => {
                        if (s.locked) return flash(false, `“${s.name}” is available on the ${s.minPlanName} plan and above.`);
                        if (canvas.elements.length && !(await confirmDialog({ title: tr("Replace the current design with “{0}”?", s.name), message: tr("You can undo this."), confirmLabel: tr("Replace design") }))) return;
                        commit(structuredClone(s.canvas));
                        if (!meta.id && s.type) setMeta((m) => ({ ...m, type: categories.some((c) => c.slug === s.type) ? s.type : m.type }));
                        setSelected([]);
                      }}>
                        <div className={cn("relative overflow-hidden rounded-md border border-slate-200 bg-white transition", s.locked ? "opacity-70" : "group-hover:border-brand-400 group-hover:shadow-md")}>
                          <LazyThumb canvas={s.canvas} data={data} />
                          {s.isNew && <span className="absolute top-1 right-1 rounded bg-brand-600 px-1 py-px text-[9px] font-semibold tracking-wide text-white uppercase shadow">{tr("New")}</span>}
                          {s.featured && !s.isNew && <span className="absolute top-1 right-1 rounded bg-amber-500 px-1 py-px text-[9px] font-semibold tracking-wide text-white uppercase shadow">{tr("Featured")}</span>}
                          {s.locked && <span className="absolute inset-0 flex items-center justify-center bg-slate-900/35"><span className="flex items-center gap-1 rounded-full bg-white/95 px-2 py-0.5 text-[10px] font-semibold text-slate-700 shadow"><Lock className="h-3 w-3" />{s.minPlanName}</span></span>}
                        </div>
                        <p className="mt-1 truncate text-[11px] font-medium text-slate-600">{s.name}</p>
                      </button>
                    ))}
                  </div>
                  <p className="mt-6 mb-2 text-[11px] font-semibold tracking-wider text-slate-500 uppercase">{tr("Blank page")}</p>
                  <div className="grid grid-cols-2 gap-2">
                    {PAGE_SIZES.map((p) => (
                      <button key={p.key} className={cn(tile, "px-3 py-2 text-left text-xs text-slate-700")} onClick={async () => {
                        if (canvas.elements.length && !(await confirmDialog({ title: tr("Start from a blank page?"), message: tr("You can undo this."), confirmLabel: tr("Start blank") }))) return;
                        commit(blankCanvas(p.w, p.h));
                        setSelected([]);
                      }}>{tr(p.label)}<span className="block text-[10px] text-slate-400">{tr("{0} × {1} pt", p.w, p.h)}</span></button>
                    ))}
                  </div>
                </div>)}

              {panel === "elements" && <ElementsPanel canvas={canvas} add={add} addElements={addElements} flash={flash} colorProps={colorProps} signatureSlots={Boolean(signatories)} />}

              {panel === "text" && <TextPanel canvas={canvas} addElements={addElements} />}

              {panel === "fields" && (<div>
                  <div className="relative mb-3">
                    <Search className="absolute top-1/2 left-2.5 h-4 w-4 -translate-y-1/2 text-slate-400" />
                    <input value={fieldQuery} onChange={(e) => setFieldQuery(e.target.value)} onKeyDown={(e) => e.stopPropagation()} className="input pl-8" placeholder={tr("Search fields")} />
                  </div>
                  <p className="mb-4 text-xs text-slate-500">{tr("Click to add — or select a text box first to insert the field into it.")}</p>
                  {[...new Set(DYNAMIC_FIELDS.map((f) => f.group))].map((g) => {
                    const items = DYNAMIC_FIELDS.filter((f) => f.group === g && `${f.label} ${f.token}`.toLowerCase().includes(fieldQuery.toLowerCase()));
                    if (!items.length) return null;
                    return (
                      <div key={g} className="mb-4">
                        <p className="mb-2 text-[11px] font-semibold tracking-wider text-slate-500 uppercase">{tr(g)}</p>
                        <div className="space-y-1.5">
                          {items.map((f) => (
                            <button key={f.token} onClick={() => insertField(f.token)} className={cn(tile, "flex w-full items-center justify-between gap-2 px-3 py-2 text-left")}>
                              <span className="min-w-0"><span className="block text-xs font-medium text-slate-800">{tr(f.label)}</span><span className="block truncate text-[11px] text-slate-400">{f.sample}</span></span>
                              <code className="mono shrink-0 rounded bg-brand-50 px-1.5 py-0.5 text-[10px] text-brand-700">{f.token}</code>
                            </button>
                          ))}
                        </div>
                      </div>
                    );
                  })}
                </div>)}

              {panel === "uploads" && (advanced ? (<div>
                    <label className="btn-primary w-full cursor-pointer">
                      <Upload className="h-4 w-4" />{" "}{tr("Upload image")}
                      <input type="file" accept="image/png,image/jpeg" className="hidden" onChange={(e) => { upload(e.target.files?.[0]); e.target.value = ""; }} />
                    </label>
                    <p className="mt-2 text-[11px] text-slate-500">{tr("PNG or JPEG up to 1.5 MB. Transparent PNGs work best for signatures.")}</p>
                    {org.logo && (<>
                        <p className="mt-5 mb-2 text-[11px] font-semibold tracking-wider text-slate-500 uppercase">{tr("Brand assets")}</p>
                        { }
                        <button onClick={() => add("logo")} className={cn(tile, "p-2")} title={tr("Add organization logo")}><img src={org.logo} alt={tr("Organization logo")} className="h-16 w-16 object-contain" /></button>
                      </>)}
                    <p className="mt-5 mb-2 text-[11px] font-semibold tracking-wider text-slate-500 uppercase">{tr("Library")}</p>
                    <div className="grid grid-cols-2 gap-2">
                      {uploads.map((u, i) => (
                         
                        <button key={i} onClick={() => addImage(u)} className={cn(tile, "flex aspect-square items-center justify-center bg-slate-50 p-2")}><img src={u} alt="" className="max-h-full max-w-full object-contain" /></button>
                      ))}
                    </div>
                    {!uploads.length && <p className="text-xs text-slate-400">{tr("No images uploaded yet.")}</p>}
                  </div>) : (<div className="rounded-lg border border-slate-200 bg-slate-50 p-4 text-sm text-slate-600"><Lock className="mb-2 h-5 w-5 text-slate-400" />{tr("Image uploads (signatures, photos, backgrounds) are available on the Professional plan.{0}", <Link href="/app/settings/billing" className="mt-3 block font-semibold text-brand-600">{tr("View plans →")}</Link>)}</div>))}

              {panel === "background" && (<PagePanel canvas={canvas} commit={commit} colorProps={colorProps} advanced={advanced} onUploadBackground={(f) => upload(f, true)} guides={guides} setGuides={setGuides} flash={flash} />)}

              {panel === "layers" && (<div>
                  <div className="space-y-0.5">
                    {[...canvas.elements].reverse().map((el) => (
                      <div key={el.id} onClick={(e) => setSelected(e.shiftKey ? [...selected, el.id] : [el.id])}
                        className={cn("group flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-xs", selected.includes(el.id) ? "bg-brand-50 text-brand-900" : "text-slate-700 hover:bg-slate-50", el.hidden && "opacity-50")}>
                        <LayerIcon el={el} />
                        <span className="flex-1 truncate">{elementLabel(el)}</span>
                        <span className="text-[10px] text-slate-400">{tr(ELEMENT_LABELS[el.type])}</span>
                        <button title={el.locked ? tr("Unlock") : tr("Lock")} onClick={(e) => { e.stopPropagation(); patchEls([el.id], { locked: !el.locked }); }} className={cn("rounded p-1 text-slate-500 hover:bg-slate-200", !el.locked && "opacity-0 group-hover:opacity-100")}>
                          {el.locked ? <Lock className="h-3.5 w-3.5" /> : <LockOpen className="h-3.5 w-3.5" />}
                        </button>
                        <button title={el.hidden ? tr("Show") : tr("Hide")} onClick={(e) => { e.stopPropagation(); patchEls([el.id], { hidden: !el.hidden }); }} className={cn("rounded p-1 text-slate-500 hover:bg-slate-200", !el.hidden && "opacity-0 group-hover:opacity-100")}>
                          {el.hidden ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                        </button>
                      </div>
                    ))}
                    {!canvas.elements.length && <p className="text-xs text-slate-400">{tr("The page is empty.")}</p>}
                  </div>
                  <p className="mt-3 text-[11px] text-slate-400">{tr("Top of the list is in front. Use the Inspector to reorder.")}</p>
                </div>)}
            </div>
          </aside>
          </div>)}

        {/* ===================== Workspace ===================== */}
        <div className="flex min-w-0 flex-1 flex-col">
          {/* contextual toolbar */}
          <div className="flex min-h-12 shrink-0 flex-wrap items-center gap-x-1 gap-y-1 border-b border-slate-200 bg-white px-3 py-1.5 whitespace-nowrap">
            <span className="mr-2 shrink-0 rounded-md bg-slate-100 px-2 py-1 text-[11px] font-semibold tracking-wide text-slate-500 uppercase">
              {!sel.length ? tr("Page") : single ? tr(ELEMENT_LABELS[single.type]) : tr("{0} selected", sel.length)}
            </span>
            {!sel.length && (<>
                <ColorPicker title={tr("Background color")} value={canvas.background} onChange={(c) => c && commit({ ...canvas, background: c }, "bg")} {...colorProps} />
                <span className="ml-2 text-xs text-slate-500">{tr("Select an element to edit it · drag on the page to select several")}</span>
              </>)}

            {textSel && (<>
                <Dropdown title={tr("Font")} width={250} label={<span className="w-28 truncate text-left" style={{ fontFamily: FONTS[textSel.font ?? "sans"].css }}>{tr(FONTS[textSel.font ?? "sans"].label)}</span>}>
                  {(close) => (
                    <div className="max-h-80 space-y-0.5 overflow-y-auto">
                      {FONT_KEYS.map((k) => (
                        <button key={k} onClick={() => { patchSel({ font: k }); close(); }} className={cn("flex w-full items-center justify-between rounded-md px-2 py-1.5 text-left text-base hover:bg-slate-100", textSel.font === k && "bg-brand-50")} style={{ fontFamily: FONTS[k].css }}>
                          {tr(FONTS[k].label)}<span className="font-sans text-[10px] text-slate-400">{FONTS[k].category}</span>
                        </button>
                      ))}
                    </div>
                  )}
                </Dropdown>
                <div className="flex items-center rounded-md border border-slate-200">
                  <ToolBtn title={tr("Decrease size")} onClick={() => patchSel((e) => ({ fontSize: Math.max(4, (e.fontSize ?? 16) - 1) }), "fs")}><Minus className="h-3.5 w-3.5" /></ToolBtn>
                  <NumberField value={textSel.fontSize ?? 16} min={4} max={300} onChange={(v) => patchSel({ fontSize: v })} className="w-14 border-0 px-1 [&_input]:text-center" />
                  <ToolBtn title={tr("Increase size")} onClick={() => patchSel((e) => ({ fontSize: Math.min(300, (e.fontSize ?? 16) + 1) }), "fs")}><Plus className="h-3.5 w-3.5" /></ToolBtn>
                </div>
                <ColorPicker title={tr("Text color")} value={textSel.color} onChange={(c) => c && patchSel({ color: c }, "color")} icon={<Type className="h-4 w-4 text-slate-600" />} {...colorProps} />
                {divider}
                <ToolBtn title={tr("Bold")} active={textSel.bold} onClick={() => patchSel({ bold: !textSel.bold })}><Bold className="h-4 w-4" /></ToolBtn>
                <ToolBtn title={tr("Italic")} active={textSel.italic} onClick={() => patchSel({ italic: !textSel.italic })}><Italic className="h-4 w-4" /></ToolBtn>
                <ToolBtn title={tr("Uppercase")} active={textSel.uppercase} onClick={() => patchSel({ uppercase: !textSel.uppercase })}><CaseUpper className="h-4 w-4" /></ToolBtn>
                <ToolBtn title={tr("Alignment")} onClick={() => patchSel({ align: textSel.align === "left" ? "center" : textSel.align === "center" ? "right" : "left" })}>
                  {textSel.align === "left" ? <AlignLeft className="h-4 w-4" /> : textSel.align === "right" ? <AlignRight className="h-4 w-4" /> : <AlignCenter className="h-4 w-4" />}
                </ToolBtn>
                <Popover title={tr("Spacing")} trigger={() => <ToolBtn title={tr("Letter & line spacing")}><MoveHorizontal className="h-4 w-4" /></ToolBtn>}>
                  <div className="space-y-4">
                    <Slider label={tr("Letter spacing")} value={textSel.letterSpacing ?? 0} min={-2} max={20} step={0.5} onChange={(v) => patchSel({ letterSpacing: v }, "ls")} />
                    <Slider label={tr("Line height")} value={textSel.lineHeight ?? 1.25} min={0.8} max={2.5} step={0.05} onChange={(v) => patchSel({ lineHeight: v }, "lh")} />
                  </div>
                </Popover>
                <ShadowControl el={textSel} patch={patchSel} colorProps={colorProps} />
                <BendControl el={textSel} patch={patchSel} />
                {divider}
                <ToolBtn title={tr("Shrink text to fit the box width (recommended for recipient names)")} active={textSel.autoFit} onClick={() => patchSel({ autoFit: !textSel.autoFit })}><Maximize className="h-4 w-4" /><span className="hidden text-xs 2xl:inline">{tr("Auto-fit")}</span></ToolBtn>
                <Dropdown title={tr("Insert field")} width={280} label={<><Braces className="h-4 w-4" /><span className="hidden text-xs xl:inline">{tr("Field")}</span></>}>
                  {(close) => (
                    <div className="max-h-80 overflow-y-auto">
                      {DYNAMIC_FIELDS.map((f) => (
                        <button key={f.token} onClick={() => { insertField(f.token); close(); }} className="flex w-full items-center justify-between rounded px-2 py-1.5 text-left text-xs hover:bg-slate-100">
                          {tr(f.label)}<code className="mono text-[10px] text-brand-700">{f.token}</code>
                        </button>
                      ))}
                    </div>
                  )}
                </Dropdown>
              </>)}

            {single && (single.type === "rect" || single.type === "ellipse") && (<>
                <ColorPicker title={tr("Fill")} allowNone value={single.fill} onChange={(c) => patchSel({ fill: c }, "fill")} {...colorProps} />
                <ColorPicker title={tr("Border color")} allowNone value={single.stroke} onChange={(c) => patchSel({ stroke: c, strokeWidth: c && !single.strokeWidth ? 2 : single.strokeWidth }, "stroke")} icon={<Square className="h-4 w-4 text-slate-600" />} {...colorProps} />
                <Popover title={tr("Border")} trigger={() => <ToolBtn title={tr("Border & corners")}><Circle className="h-4 w-4" /><span className="text-xs">{tr("Border")}</span></ToolBtn>}>
                  <div className="space-y-4">
                    <Slider label={tr("Border weight")} value={single.strokeWidth ?? 0} min={0} max={30} step={0.5} onChange={(v) => patchSel({ strokeWidth: v, stroke: single.stroke ?? "#0f172a" }, "sw")} />
                    {single.type === "rect" && <Slider label={tr("Corner radius")} value={single.radius ?? 0} min={0} max={Math.round(Math.min(single.w, single.h) / 2)} step={1} onChange={(v) => patchSel({ radius: v }, "rad")} />}
                  </div>
                </Popover>
              </>)}
            {single?.type === "line" && (<>
                <ColorPicker title={tr("Line color")} value={single.stroke} onChange={(c) => c && patchSel({ stroke: c }, "stroke")} {...colorProps} />
                <div className="w-48 px-2"><Slider label={tr("Weight")} value={single.strokeWidth ?? 2} min={0.25} max={20} step={0.25} onChange={(v) => patchSel({ strokeWidth: v, h: Math.max(8, v + 4) }, "sw")} /></div>
              </>)}
            {single?.type === "qr" && (<>
                <ColorPicker title={tr("QR color")} value={single.fg} onChange={(c) => c && patchSel({ fg: c }, "fg")} {...colorProps} />
                <ColorPicker title={tr("QR background")} value={single.bg} onChange={(c) => c && patchSel({ bg: c }, "bg2")} icon={<Square className="h-4 w-4 text-slate-600" />} {...colorProps} />
                <span className="ml-2 text-xs text-slate-500">{tr("Encodes each certificate's verification URL — keep strong contrast.")}</span>
              </>)}
            {single?.type === "seal" && (<>
                <ColorPicker title={tr("Seal color")} value={single.fill} onChange={(c) => c && patchSel({ fill: c }, "fill")} {...colorProps} />
                <ColorPicker title={tr("Ink color")} value={single.color} onChange={(c) => c && patchSel({ color: c }, "color")} icon={<Type className="h-4 w-4 text-slate-600" />} {...colorProps} />
                <input value={single.text ?? ""} onChange={(e) => patchSel({ text: e.target.value }, "sealtext")} onKeyDown={(e) => e.stopPropagation()} className="input h-8 w-32 py-1 text-xs" placeholder="{{initials}}" title={tr("Seal text")} />
                <input value={single.subtext ?? ""} onChange={(e) => patchSel({ subtext: e.target.value }, "sealsub")} onKeyDown={(e) => e.stopPropagation()} className="input h-8 w-28 py-1 text-xs" placeholder={tr("CERTIFIED")} title={tr("Seal subtext")} />
                <select value={single.font ?? "serif"} onChange={(e) => patchSel({ font: e.target.value as CanvasElement["font"] })} className="input h-8 w-36 py-1 text-xs" aria-label={tr("Seal font")}>
                  {FONT_KEYS.map((k) => <option key={k} value={k}>{tr(FONTS[k].label)}</option>)}
                </select>
              </>)}
            {single?.type === "image" && (<>
                {single.source === "library" && single.vector && (<ColorPicker title={tr("Graphic color")} value={single.tint} onChange={async (c) => {
                    if (!c || !single.vector) return;
                    try { patchSel({ tint: c, src: await rasterizeVector(single.vector, c) }, "tint"); } catch (x) { flash(false, (x as Error).message); }
                  }} {...colorProps} />)}
                {advanced && single.source !== "library" && (<label className="btn-secondary btn-sm cursor-pointer"><Upload className="h-3.5 w-3.5" />{" "}{tr("Replace image")}
                    <input type="file" accept="image/png,image/jpeg" className="hidden" onChange={async (e) => { const f = e.target.files?.[0]; if (f) { try { const src = await readImage(f); patchSel({ src }); setUploads((u) => [src, ...u]); } catch (x) { flash(false, (x as Error).message); } } }} />
                  </label>)}
                <div className="ml-2 flex rounded-lg bg-slate-100 p-0.5 text-xs font-medium">
                  {(["contain", "cover"] as const).map((f) => (
                    <button key={f} onClick={() => patchSel({ fit: f })} className={cn("rounded-md px-2.5 py-1", (single.fit ?? "contain") === f ? "bg-white shadow-sm" : "text-slate-500")}>{f === "contain" ? tr("Fit") : tr("Fill")}</button>
                  ))}
                </div>
              </>)}
            {single?.type === "signature" && (<>
                <select value={single.signatoryId ?? ""} onChange={(e) => patchSel({ signatoryId: e.target.value || null })} className="input h-8 w-56 py-1 text-xs" aria-label={tr("Signatory")}>
                  <option value="">{tr("Choose a signatory…")}</option>
                  {(signatories ?? []).filter((s) => s.active || s.id === single.signatoryId).map((s) => <option key={s.id} value={s.id}>{s.name}{s.designation ? ` · ${s.designation}` : ""}</option>)}
                </select>
                <ColorPicker title={tr("Name color")} value={single.color} onChange={(c) => c && patchSel({ color: c }, "color")} icon={<Type className="h-4 w-4 text-slate-600" />} {...colorProps} />
                <ColorPicker title={tr("Designation color")} value={single.fill} onChange={(c) => c && patchSel({ fill: c }, "fill")} {...colorProps} />
                <ColorPicker title={tr("Line color")} value={single.stroke} onChange={(c) => c && patchSel({ stroke: c }, "stroke")} icon={<Minus className="h-4 w-4 text-slate-600" />} {...colorProps} />
                <select value={single.font ?? "lora"} onChange={(e) => patchSel({ font: e.target.value as CanvasElement["font"] })} className="input h-8 w-32 py-1 text-xs" aria-label={tr("Font")}>
                  {FONT_KEYS.map((k) => <option key={k} value={k}>{tr(FONTS[k].label)}</option>)}
                </select>
                <NumberField label={tr("Size")} value={single.fontSize ?? 12} min={6} max={40} onChange={(v) => patchSel({ fontSize: v }, "fs")} />
                {signatories && !signatories.length && <span className="ml-2 text-xs text-slate-500">{tr("Add signatories under Settings → Signatories.")}</span>}
              </>)}
            {single?.type === "logo" && <span className="text-xs text-slate-500">{tr("Displays your organization logo from Settings → Organization profile.")}</span>}

            {sel.length > 0 && (<div className="ml-auto flex shrink-0 items-center gap-0.5 pl-3">
                <ToolBtn title={sel.every((e) => e.locked) ? tr("Unlock") : tr("Lock")} onClick={() => patchSel({ locked: !sel.every((e) => e.locked) })}>{sel.every((e) => e.locked) ? <Lock className="h-4 w-4" /> : <LockOpen className="h-4 w-4" />}</ToolBtn>
                <ToolBtn title={tr("Duplicate (Ctrl+D)")} onClick={() => duplicate()}><Copy className="h-4 w-4" /></ToolBtn>
                <ToolBtn title={tr("Delete (Del)")} onClick={del} className="hover:bg-red-50 hover:text-red-600"><Trash2 className="h-4 w-4" /></ToolBtn>
              </div>)}
          </div>

          <div ref={stageWrap} className="relative flex min-h-0 flex-1">
            {!asideOpen && (<button onClick={() => setAsideOpen(true)} title={tr("Show {0} panel (Ctrl+[)", (panelDef && tr(panelDef.title).toLowerCase()) ?? tr("side"))} aria-label={tr("Expand side panel")}
                className="absolute top-3 left-0 z-20 flex items-center gap-1.5 rounded-r-lg border border-l-0 border-slate-200 bg-white py-1.5 pr-2.5 pl-1.5 text-xs font-medium text-slate-600 shadow-sm transition hover:bg-slate-50 hover:text-slate-900">
                <PanelLeftOpen className="h-4 w-4" />{tr(panelDef?.label)}
              </button>)}
            <div className="absolute top-3 right-3 z-20 flex items-center gap-1 rounded-lg border border-slate-200 bg-white p-0.5 shadow-sm">
              <button onClick={toggleFocus} title={focusMode ? tr("Exit focus mode (Ctrl+\\)") : tr("Focus mode — hide both panels (Ctrl+\\)")} aria-pressed={focusMode}
                className={cn("flex h-7 items-center gap-1 rounded-md px-1.5 text-xs font-medium transition", focusMode ? "bg-brand-50 text-brand-700" : "text-slate-500 hover:bg-slate-100 hover:text-slate-800")}>
                {focusMode ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}<span className="hidden xl:inline">{focusMode ? tr("Exit focus") : tr("Focus")}</span>
              </button>
              <button onClick={() => setInspectorOpen((o) => !o)} title={inspectorOpen ? tr("Collapse Inspector (Ctrl+])") : tr("Expand Inspector (Ctrl+])")} aria-label={inspectorOpen ? tr("Collapse Inspector") : tr("Expand Inspector")}
                className="flex h-7 w-7 items-center justify-center rounded-md text-slate-500 transition hover:bg-slate-100 hover:text-slate-800">
                {inspectorOpen ? <PanelRightClose className="h-4 w-4" /> : <PanelRightOpen className="h-4 w-4" />}
              </button>
            </div>
            <Stage
              canvas={canvas}
              pageGuides={guides}
              data={data}
              zoom={zoom}
              selected={selected}
              editingId={editingId}
              onSelect={setSelected}
              onLive={live}
              onBegin={begin}
              onEnd={end}
              onEditText={(id) => { begin(); setEditingId(id); setSelected([id]); }}
              onTextInput={(id, text) => live({ ...canvas, elements: canvas.elements.map((e) => (e.id === id ? { ...e, text, h: textHeight({ ...e, text }) } : e)) })}
              onStopEditing={() => { setEditingId(null); end(); }}
              onZoom={setZoom}
            />
            {toast && (<div className={cn("absolute top-4 left-1/2 z-10 flex -translate-x-1/2 items-center gap-2 rounded-lg px-4 py-2 text-sm font-medium text-white shadow-lg", toast.ok ? "bg-slate-900" : "bg-red-600")}>
                {toast.ok && <Check className="h-4 w-4 text-emerald-400" />}{tr.message(toast.text)}
              </div>)}
          </div>

          {/* status bar */}
          <footer className="flex h-10 shrink-0 items-center gap-4 overflow-hidden border-t border-slate-200 bg-white px-4 text-xs whitespace-nowrap text-slate-500">
            <span>{tr("{0} · {1} × {2} pt", tr(PAGE_SIZES.find((p) => p.w === canvas.width && p.h === canvas.height)?.label) ?? tr("Custom"), canvas.width, canvas.height)}</span>
            <span className="hidden xl:inline">{tr("{0} elements", canvas.elements.length)}</span>
            {single && <span className="mono hidden 2xl:inline">X {Math.round(single.x)} · Y {Math.round(single.y)} · {Math.round(single.w)} × {Math.round(single.h)}{single.rotation ? ` · ${single.rotation}°` : ""}</span>}
            <button onClick={() => { setSelected([]); setInspectorOpen(true); }} className={cn("flex items-center gap-1.5 rounded-full px-2 py-0.5 font-medium", passed === checks.length ? "bg-emerald-50 text-emerald-700" : "bg-amber-50 text-amber-700")} title={tr("Verification readiness — see the Inspector")}>
              <span className={cn("h-1.5 w-1.5 rounded-full", passed === checks.length ? "bg-emerald-500" : "bg-amber-500")} />{" "}{tr("Readiness {0}/{1}", passed, checks.length)}
            </button>
            <div className="ml-auto flex shrink-0 items-center gap-1 bg-white pl-2">
              <ToolBtn title={tr("Zoom out")} onClick={() => setZoom((z) => Math.max(0.2, Math.round((z - 0.1) * 100) / 100))} className="h-7 min-w-7"><Minus className="h-3.5 w-3.5" /></ToolBtn>
              <input type="range" min={20} max={300} value={Math.round(zoom * 100)} onChange={(e) => setZoom(Number(e.target.value) / 100)} className="hidden w-24 accent-brand-600 2xl:block" aria-label={tr("Zoom")} />
              <ToolBtn title={tr("Zoom in")} onClick={() => setZoom((z) => Math.min(3, Math.round((z + 0.1) * 100) / 100))} className="h-7 min-w-7"><Plus className="h-3.5 w-3.5" /></ToolBtn>
              <span className="w-10 text-right font-medium text-slate-700">{Math.round(zoom * 100)}%</span>
              <button onClick={fit} className="ml-1 rounded-md border border-slate-200 px-2 py-1 font-medium text-slate-600 hover:bg-slate-50">{tr("Fit")}</button>
            </div>
          </footer>
        </div>

        <div className={cn("shrink-0 overflow-hidden transition-[width] duration-200 ease-out", inspectorOpen ? "w-72" : "w-0")} aria-hidden={!inspectorOpen} inert={!inspectorOpen}>
          <div className="flex h-full w-72">
        <Inspector
          canvas={canvas}
          sel={sel}
          onPatch={patchSel}
          onPage={commit}
          onAlign={align}
          onReorder={reorder}
          onDuplicate={() => duplicate()}
          onDelete={del}
          docColors={docColors}
          brandColors={org.brand}
          onSelect={setSelected}
        />
          </div>
        </div>
      </div>

      <Modal open={showShortcuts} onClose={() => setShowShortcuts(false)} title={tr("Keyboard shortcuts")} wide>
        <dl className="grid gap-x-8 gap-y-2 sm:grid-cols-2">
          {SHORTCUTS.map(([k, v]) => (
            <div key={k} className="flex items-center justify-between gap-3 border-b border-slate-100 py-1.5 text-sm">
              <dt className="text-slate-600">{tr(v)}</dt>
              <dd><kbd className="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 font-mono text-[11px] text-slate-700">{k}</kbd></dd>
            </div>
          ))}
        </dl>
      </Modal>
    </div>
  );
}

function LayerIcon({ el }: { el: CanvasElement }) {
  const cls = "h-3.5 w-3.5 shrink-0 text-slate-400";
  switch (el.type) {
    case "text": return <Type className={cls} />;
    case "rect": return <Square className={cls} />;
    case "ellipse": return <Circle className={cls} />;
    case "line": return <Minus className={cls} />;
    case "qr": return <QrCode className={cls} />;
    case "seal": return <Stamp className={cls} />;
    case "signature": return <PenLine className={cls} />;
    default: return <ImageIcon className={cls} />;
  }
}

/** Renders a library thumbnail only once it scrolls into view (the library holds dozens of designs). */
function LazyThumb({ canvas, data }: { canvas: CanvasDesign; data: RenderData }) {
  const ref = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || visible) return;
    const io = new IntersectionObserver((entries) => { if (entries.some((e) => e.isIntersecting)) { setVisible(true); io.disconnect(); } }, { rootMargin: "200px" });
    io.observe(el);
    return () => io.disconnect();
  }, [visible]);
  return (
    <div ref={ref}>
      <TemplateThumb canvas={canvas} data={{ ...data, rawPlaceholders: false }} render={visible} className="bg-slate-50 p-1.5" frameClassName="shadow-sm ring-1 ring-slate-900/10" />
    </div>
  );
}
