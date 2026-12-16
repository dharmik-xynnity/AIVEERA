"use client";

import { useTr } from "#tr";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowRight, BadgeCheck, CornerDownLeft, FilePlus2, FileSearch, Layers, Search } from "lucide-react";
import { cn } from "@/lib/utils";

export interface PaletteItem {
  label: string;
  href: string;
  group: string;
  hint?: string;
}

/** Ctrl/⌘+K command palette: jump anywhere, run common actions, or search certificates. */
export function CommandPalette({ items, searchBase }: { items: PaletteItem[]; searchBase: string }) {
  const tr = useTr();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [idx, setIdx] = useState(0);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setOpen((o) => !o);
      }
    };
    const onOpen = () => setOpen(true);
    window.addEventListener("keydown", onKey);
    window.addEventListener("aiveera:palette", onOpen);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("aiveera:palette", onOpen);
    };
  }, []);
  useEffect(() => {
    if (open) {
      setQ("");
      setIdx(0);
      setTimeout(() => input.current?.focus(), 10);
    }
  }, [open]);

  const results = useMemo(() => {
    const s = q.trim().toLowerCase();
    const list = items.filter((i) => !s || `${i.label} ${i.group}`.toLowerCase().includes(s));
    if (s) list.push({ label: tr("Search certificates for “{0}”", q.trim()), href: `${searchBase}?q=${encodeURIComponent(q.trim())}`, group: "Search" });
    return list;
  }, [q, items, searchBase, tr]);

  if (!open) return null;
  const go = (i: PaletteItem) => {
    setOpen(false);
    router.push(i.href);
  };
  const icon = (g: string) => (g === "Actions" ? FilePlus2 : g === "Search" ? FileSearch : g === "Public" ? BadgeCheck : Layers);

  return (
    <div className="fixed inset-0 z-[60] flex items-start justify-center bg-slate-900/40 p-4 pt-[12vh] backdrop-blur-sm" onMouseDown={(e) => e.target === e.currentTarget && setOpen(false)}>
      <div className="w-full max-w-xl overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl" role="dialog" aria-label={tr("Command palette")}>
        <div className="flex items-center gap-3 border-b border-slate-100 px-4">
          <Search className="h-5 w-5 text-slate-400" />
          <input
            ref={input}
            value={q}
            onChange={(e) => { setQ(e.target.value); setIdx(0); }}
            onKeyDown={(e) => {
              if (e.key === "Escape") setOpen(false);
              if (e.key === "ArrowDown") { e.preventDefault(); setIdx((i) => Math.min(results.length - 1, i + 1)); }
              if (e.key === "ArrowUp") { e.preventDefault(); setIdx((i) => Math.max(0, i - 1)); }
              if (e.key === "Enter" && results[idx]) go(results[idx]);
            }}
            className="h-14 flex-1 border-0 bg-transparent text-base outline-none placeholder:text-slate-400"
            placeholder={tr("Jump to a page, run an action, or search certificates…")}
          />
          <kbd className="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 font-mono text-[10px] text-slate-500">ESC</kbd>
        </div>
        <ul className="max-h-[50vh] overflow-y-auto p-2">
          {results.map((r, i) => {
            const Icon = icon(r.group);
            const header = r.group !== results[i - 1]?.group;
            return (
              <li key={`${r.group}-${r.href}-${r.label}`}>
                {header && <p className="px-3 pt-3 pb-1 text-[11px] font-semibold tracking-wider text-slate-400 uppercase">{r.group}</p>}
                <button
                  onMouseEnter={() => setIdx(i)}
                  onClick={() => go(r)}
                  className={cn("flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left text-sm", i === idx ? "bg-brand-50 text-brand-900" : "text-slate-700")}
                >
                  <Icon className={cn("h-4 w-4", i === idx ? "text-brand-600" : "text-slate-400")} />
                  <span className="flex-1">{tr(r.label)}</span>
                  {r.hint && <span className="text-xs text-slate-400">{tr(r.hint)}</span>}
                  {i === idx ? <CornerDownLeft className="h-3.5 w-3.5 text-brand-500" /> : <ArrowRight className="h-3.5 w-3.5 text-transparent" />}
                </button>
              </li>
            );
          })}
          {!results.length && <li className="px-3 py-8 text-center text-sm text-slate-500">{tr("No matches")}</li>}
        </ul>
        <div className="flex items-center gap-4 border-t border-slate-100 bg-slate-50 px-4 py-2 text-[11px] text-slate-500">
          <span>{tr("{0} navigate", <kbd className="font-mono">↑↓</kbd>)}</span>
          <span>{tr("{0} open", <kbd className="font-mono">↵</kbd>)}</span>
          <span className="ml-auto">{tr("AIVEERA command palette")}</span>
        </div>
      </div>
    </div>
  );
}
