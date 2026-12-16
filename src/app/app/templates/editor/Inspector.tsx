"use client";

import { useTr } from "#tr";
import {
  AlignCenterHorizontal, AlignCenterVertical, AlignEndHorizontal, AlignEndVertical, AlignStartHorizontal, AlignStartVertical,
  ArrowDown, ArrowUp, ChevronsDown, ChevronsUp, CircleAlert, CircleCheck, Copy, Eye, EyeOff, Lock, LockOpen, Trash2,
} from "lucide-react";
import { ELEMENT_LABELS, PAGE_SIZES } from "@/lib/certificate/canvas-utils";
import type { CanvasDesign, CanvasElement } from "@/lib/types";
import { cn } from "@/lib/utils";
import { ColorPicker, NumberField, Slider, ToolBtn } from "./controls";

type AlignDir = "left" | "hcenter" | "right" | "top" | "vcenter" | "bottom";

function Section({ title, children, aside }: { title: string; children: React.ReactNode; aside?: React.ReactNode }) {
  return (
    <section className="border-b border-slate-200 px-4 py-4">
      <div className="mb-3 flex items-center justify-between">
        <h4 className="text-[11px] font-semibold tracking-wider text-slate-500 uppercase">{title}</h4>
        {aside}
      </div>
      {children}
    </section>
  );
}

/** Pre-publish checks that make sure a design produces verifiable certificates. */
export function readiness(c: CanvasDesign) {
  const visible = c.elements.filter((e) => !e.hidden);
  const texts = visible.filter((e) => e.type === "text").map((e) => e.text ?? "").join(" ");
  const offPage = visible.filter((e) => e.x + e.w < 0 || e.y + e.h < 0 || e.x > c.width || e.y > c.height);
  const qr = visible.find((e) => e.type === "qr");
  return [
    { ok: /\{\{\s*(recipient|name)\s*\}\}/i.test(texts), label: "Recipient name field", hint: "Add the {{recipient}} field so each certificate shows its holder." },
    { ok: Boolean(qr), label: "Verification QR code", hint: "Add a QR code so verifiers can scan to the official page." },
    { ok: !qr || Math.min(qr.w, qr.h) >= 48, label: "QR code is scannable", hint: "Make the QR code at least 48 pt wide for reliable scanning." },
    { ok: /\{\{\s*certificateId\s*\}\}/i.test(texts), label: "Certificate ID printed", hint: "Print {{certificateId}} so the ID can be typed in manually." },
    { ok: /\{\{\s*(issueDate|details)\s*\}\}/i.test(texts), label: "Issue date shown", hint: "Include {{issueDate}} or {{details}}." },
    { ok: offPage.length === 0, label: "All elements on the page", hint: `${offPage.length} element(s) are outside the page.` },
    ...(visible.some((e) => e.type === "signature")
      ? [{ ok: visible.every((e) => e.type !== "signature" || Boolean(e.signatoryId)), label: "Every signature slot has a signatory", hint: "Choose who signs in each signature slot (select the slot, then pick a signatory in the toolbar)." }]
      : []),
  ];
}

export function Inspector({ canvas, sel, onPatch, onPage, onAlign, onReorder, onDuplicate, onDelete, docColors, brandColors, onSelect }: {
  canvas: CanvasDesign;
  sel: CanvasElement[];
  onPatch: (p: Partial<CanvasElement> | ((e: CanvasElement) => Partial<CanvasElement>), key?: string) => void;
  onPage: (c: CanvasDesign, key?: string) => void;
  onAlign: (d: AlignDir) => void;
  onReorder: (m: "up" | "down" | "top" | "bottom") => void;
  onDuplicate: () => void;
  onDelete: () => void;
  docColors: string[];
  brandColors: string[];
  onSelect: (ids: string[]) => void;
}) {
  const tr = useTr();
  const single = sel.length === 1 ? sel[0] : null;
  const colorProps = { docColors, brandColors };

  if (!sel.length) {
    const checks = readiness(canvas);
    const passed = checks.filter((c) => c.ok).length;
    const size = PAGE_SIZES.find((p) => p.w === canvas.width && p.h === canvas.height);
    return (
      <aside className="w-72 shrink-0 overflow-y-auto border-l border-slate-200 bg-white">
        <div className="border-b border-slate-200 px-4 py-3"><p className="text-sm font-semibold text-slate-900">{tr("Page")}</p><p className="text-xs text-slate-500">{tr("{0} · {1} × {2} pt", tr(size?.label) ?? tr("Custom size"), canvas.width, canvas.height)}</p></div>
        <Section title={tr("Background")}>
          <div className="flex items-center gap-2">
            <ColorPicker title={tr("Background color")} value={canvas.background} onChange={(c) => c && onPage({ ...canvas, background: c }, "bg")} {...colorProps} />
            <span className="mono text-xs text-slate-600">{canvas.background}</span>
          </div>
          {canvas.backgroundImage && (
            <div className="mt-3"><Slider label={tr("Image opacity")} value={canvas.backgroundOpacity ?? 1} min={0.05} max={1} step={0.05} format={(v) => `${Math.round(v * 100)}%`} onChange={(v) => onPage({ ...canvas, backgroundOpacity: v }, "bgop")} /></div>
          )}
        </Section>
        <Section title={tr("Verification readiness")} aside={<span className={cn("rounded-full px-2 py-0.5 text-[11px] font-semibold", passed === checks.length ? "bg-emerald-50 text-emerald-700" : "bg-amber-50 text-amber-700")}>{passed}/{checks.length}</span>}>
          <ul className="space-y-2.5">
            {checks.map((c) => (
              <li key={c.label} className="flex gap-2 text-xs">
                {c.ok ? <CircleCheck className="h-4 w-4 shrink-0 text-emerald-600" /> : <CircleAlert className="h-4 w-4 shrink-0 text-amber-500" />}
                <span><span className={cn("block font-medium", c.ok ? "text-slate-700" : "text-slate-900")}>{tr(c.label)}</span>{!c.ok && <span className="text-slate-500">{tr(c.hint)}</span>}</span>
              </li>
            ))}
          </ul>
        </Section>
        <Section title={tr("Elements")}>
          <p className="text-xs text-slate-500">{tr("{0} elements · {1} locked · {2} hidden", canvas.elements.length, canvas.elements.filter((e) => e.locked).length, canvas.elements.filter((e) => e.hidden).length)}</p>
          <button className="btn-secondary btn-sm mt-3 w-full" onClick={() => onSelect(canvas.elements.filter((e) => !e.hidden && !e.locked).map((e) => e.id))}>{tr("Select all unlocked")}</button>
        </Section>
      </aside>
    );
  }

  const allLocked = sel.every((e) => e.locked);
  const allHidden = sel.every((e) => e.hidden);
  return (
    <aside className="w-72 shrink-0 overflow-y-auto border-l border-slate-200 bg-white">
      <div className="border-b border-slate-200 px-4 py-3">
        {single ? (
          <>
            <p className="text-[11px] font-semibold tracking-wider text-brand-600 uppercase">{tr(ELEMENT_LABELS[single.type])}</p>
            <input value={single.name ?? ""} placeholder={single.type === "text" ? tr("Layer name (optional)") : tr(ELEMENT_LABELS[single.type])} onChange={(e) => onPatch({ name: e.target.value || undefined }, "name")} onKeyDown={(e) => e.stopPropagation()}
              className="mt-1 w-full rounded-md border border-transparent px-1 py-0.5 text-sm font-semibold text-slate-900 hover:border-slate-200 focus:border-brand-400 focus:outline-none" />
          </>
        ) : (
          <p className="text-sm font-semibold text-slate-900">{tr("{0} elements selected", sel.length)}</p>
        )}
      </div>

      {single?.type === "text" && (
        <Section title={tr("Content")}>
          <textarea value={single.text ?? ""} rows={3} placeholder="Type text or insert a field like {{recipient}}" onChange={(e) => onPatch({ text: e.target.value }, "content")} onKeyDown={(e) => e.stopPropagation()} className="input text-sm" />
          <p className="hint">{tr("Use fields like {{recipient}} — they are filled for every certificate.")}</p>
        </Section>
      )}

      {single && (
        <Section title={tr("Transform")}>
          <div className="grid grid-cols-2 gap-2">
            <NumberField label="X" value={single.x} onChange={(v) => onPatch({ x: v })} />
            <NumberField label="Y" value={single.y} onChange={(v) => onPatch({ y: v })} />
            <NumberField label="W" value={single.w} min={4} onChange={(v) => onPatch({ w: v })} />
            <NumberField label="H" value={single.h} min={4} onChange={(v) => single.type !== "text" && onPatch({ h: v })} />
            <NumberField label={tr("Rotate")} value={single.rotation} min={-180} max={180} suffix="°" onChange={(v) => onPatch({ rotation: v })} className="col-span-2" />
          </div>
          {single.type === "text" && <p className="hint">{tr("Text height grows automatically with its content.")}</p>}
        </Section>
      )}

      <Section title={tr("Appearance")}>
        <Slider label={tr("Opacity")} value={sel[0].opacity ?? 1} min={0.05} max={1} step={0.05} format={(v) => `${Math.round(v * 100)}%`} onChange={(v) => onPatch({ opacity: v }, "op")} />
      </Section>

      <Section title={sel.length > 1 ? tr("Align selection") : tr("Align to page")}>
        <div className="grid grid-cols-6 gap-1">
          {([["left", AlignStartVertical], ["hcenter", AlignCenterVertical], ["right", AlignEndVertical], ["top", AlignStartHorizontal], ["vcenter", AlignCenterHorizontal], ["bottom", AlignEndHorizontal]] as const).map(([k, I]) => (
            <ToolBtn key={k} title={tr("Align {0}", k.replace("hcenter", "center").replace("vcenter", "middle"))} onClick={() => onAlign(k)} className="border border-slate-200"><I className="h-4 w-4" /></ToolBtn>
          ))}
        </div>
      </Section>

      <Section title={tr("Arrange")}>
        <div className="grid grid-cols-4 gap-1">
          <ToolBtn title={tr("Bring forward")} onClick={() => onReorder("up")} className="border border-slate-200"><ArrowUp className="h-4 w-4" /></ToolBtn>
          <ToolBtn title={tr("Send backward")} onClick={() => onReorder("down")} className="border border-slate-200"><ArrowDown className="h-4 w-4" /></ToolBtn>
          <ToolBtn title={tr("Bring to front")} onClick={() => onReorder("top")} className="border border-slate-200"><ChevronsUp className="h-4 w-4" /></ToolBtn>
          <ToolBtn title={tr("Send to back")} onClick={() => onReorder("bottom")} className="border border-slate-200"><ChevronsDown className="h-4 w-4" /></ToolBtn>
        </div>
      </Section>

      <div className="grid grid-cols-2 gap-2 p-4">
        <button className="btn-secondary btn-sm" onClick={() => onPatch({ locked: !allLocked })}>{allLocked ? <LockOpen className="h-3.5 w-3.5" /> : <Lock className="h-3.5 w-3.5" />}{allLocked ? tr("Unlock") : tr("Lock")}</button>
        <button className="btn-secondary btn-sm" onClick={() => onPatch({ hidden: !allHidden })}>{allHidden ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}{allHidden ? tr("Show") : tr("Hide")}</button>
        <button className="btn-secondary btn-sm" onClick={onDuplicate}><Copy className="h-3.5 w-3.5" />{" "}{tr("Duplicate")}</button>
        <button className="btn-secondary btn-sm text-red-600 hover:bg-red-50" onClick={onDelete}><Trash2 className="h-3.5 w-3.5" />{" "}{tr("Delete")}</button>
      </div>
    </aside>
  );
}
