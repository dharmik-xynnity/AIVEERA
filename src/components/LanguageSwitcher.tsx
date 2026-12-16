"use client";

import { useTr } from "#tr";
import { useRouter } from "next/navigation";
import { useEffect, useId, useLayoutEffect, useRef, useState, useTransition } from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown, Globe, Loader2 } from "lucide-react";
import { setLocaleAction } from "@/lib/actions/locale";
import { LOCALES } from "@/lib/i18n";
import { useI18n } from "@/lib/i18n/client";
import type { Locale } from "@/lib/types";
import { cn } from "@/lib/utils";

const MENU_WIDTH = 272;

/** Interface language menu: each language in its own script, with its English name. The page re-renders in the chosen one. */
export function LanguageSwitcher({ className, compact = false }: { className?: string; compact?: boolean }) {
  const tr = useTr();
  const { locale, t } = useI18n();
  const router = useRouter();
  const id = useId();
  const [pending, start] = useTransition();
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [pos, setPos] = useState<{ left: number; top?: number; bottom?: number } | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const typed = useRef({ text: "", at: 0 });
  const current = LOCALES.find((l) => l.code === locale) ?? LOCALES[0];

  const show = () => {
    setActive(Math.max(0, LOCALES.findIndex((l) => l.code === locale)));
    setOpen(true);
  };
  const hide = (refocus = true) => {
    setOpen(false);
    if (refocus) button.current?.focus();
  };
  const choose = (code: Locale) => {
    hide();
    if (code === locale) return;
    start(async () => {
      await setLocaleAction(code);
      router.refresh();
    });
  };

  // the menu is drawn on <body>, so no parent can clip it; keep it under the button and inside the window
  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      const r = button.current?.getBoundingClientRect();
      if (!r) return;
      const left = Math.min(Math.max(8, r.right - MENU_WIDTH), window.innerWidth - MENU_WIDTH - 8);
      const below = window.innerHeight - r.bottom;
      setPos(below < 380 && r.top > below ? { left, bottom: window.innerHeight - r.top + 8 } : { left, top: r.bottom + 8 });
    };
    place();
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [open]);

  useEffect(() => {
    if (open && pos) list.current?.focus();
  }, [open, pos]);

  useEffect(() => {
    if (!open) return;
    // capture phase: parent menus (the user menu) must not treat a click in this menu as "outside"
    const onDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (!menu.current?.contains(target) && !button.current?.contains(target)) setOpen(false);
    };
    document.addEventListener("pointerdown", onDown, true);
    return () => document.removeEventListener("pointerdown", onDown, true);
  }, [open]);

  const onKeyDown = (e: React.KeyboardEvent) => {
    const last = LOCALES.length - 1;
    if (e.key === "Escape") { e.stopPropagation(); hide(); }
    else if (e.key === "Tab") hide(false);
    else if (e.key === "ArrowDown") { e.preventDefault(); setActive((a) => (a === last ? 0 : a + 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setActive((a) => (a === 0 ? last : a - 1)); }
    else if (e.key === "Home") { e.preventDefault(); setActive(0); }
    else if (e.key === "End") { e.preventDefault(); setActive(last); }
    else if (e.key === "Enter" || e.key === " ") { e.preventDefault(); choose(LOCALES[active].code); }
    else if (e.key.length === 1) {
      const now = Date.now();
      typed.current = { text: (now - typed.current.at < 700 ? typed.current.text : "") + e.key.toLowerCase(), at: now };
      const hit = LOCALES.findIndex((l) => l.english.toLowerCase().startsWith(typed.current.text) || l.label.toLowerCase().startsWith(typed.current.text));
      if (hit >= 0) setActive(hit);
    }
  };

  return (
    <div className={cn("inline-flex", className)}>
      <button
        ref={button}
        type="button"
        onClick={() => (open ? hide() : show())}
        onKeyDown={(e) => { if (!open && (e.key === "ArrowDown" || e.key === "ArrowUp")) { e.preventDefault(); show(); } }}
        disabled={pending}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? `${id}-list` : undefined}
        aria-label={`${t("lang.label")}: ${current.english}`}
        className={cn(
          "group inline-flex h-9 items-center gap-2 rounded-full border bg-white pr-2.5 pl-1 text-[13px] font-medium text-slate-700 shadow-sm transition focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:ring-offset-1 focus-visible:outline-none",
          open ? "border-brand-300 ring-2 ring-brand-100" : "border-line hover:border-brand-200 hover:bg-brand-50/40",
        )}
      >
        <span lang={current.code} className="flex h-7 w-7 items-center justify-center rounded-full bg-gradient-to-br from-brand-500 to-brand-800 text-[12px] leading-none font-semibold text-white" aria-hidden>
          {pending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : current.glyph}
        </span>
        <span lang={current.code} className={cn(compact && "hidden sm:inline")}>{tr(current.label)}</span>
        <ChevronDown className={cn("h-3.5 w-3.5 text-slate-400 transition-transform duration-200", open && "rotate-180")} aria-hidden />
      </button>

      {open && pos && createPortal(
        <div
          ref={menu}
          style={{ left: pos.left, top: pos.top, bottom: pos.bottom, width: MENU_WIDTH }}
          className="fixed z-[80] overflow-hidden rounded-2xl border border-line bg-white shadow-[0_20px_50px_-12px_rgba(8,21,52,0.3)] motion-safe:animate-[lang-in_140ms_ease-out]"
        >
          <div className="flex items-center gap-2 bg-gradient-to-r from-brand-950 to-brand-700 px-4 py-3 text-white">
            <Globe className="h-4 w-4 opacity-80" aria-hidden />
            <span id={`${id}-title`} className="text-[13px] font-semibold">{t("lang.choose")}</span>
            <span className="ml-auto rounded-full bg-white/15 px-2 py-0.5 text-[11px] font-medium">{LOCALES.length}</span>
          </div>
          <ul
            ref={list}
            id={`${id}-list`}
            role="listbox"
            tabIndex={0}
            aria-labelledby={`${id}-title`}
            aria-activedescendant={`${id}-${LOCALES[active].code}`}
            onKeyDown={onKeyDown}
            className="max-h-80 space-y-0.5 overflow-y-auto p-1.5 outline-none"
          >
            {LOCALES.map((l, i) => {
              const selected = l.code === locale;
              return (
                <li
                  key={l.code}
                  id={`${id}-${l.code}`}
                  role="option"
                  aria-selected={selected}
                  onPointerMove={() => setActive(i)}
                  onClick={() => choose(l.code)}
                  className={cn("flex cursor-pointer items-center gap-3 rounded-xl px-2.5 py-2 transition-colors", i === active && (selected ? "bg-brand-100/70" : "bg-slate-100"), i !== active && selected && "bg-brand-50")}
                >
                  <span lang={l.code} aria-hidden className={cn("flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[15px] font-semibold", selected ? "bg-gradient-to-br from-brand-500 to-brand-800 text-white" : "bg-slate-100 text-slate-600 ring-1 ring-line")}>{l.glyph}</span>
                  <span className="min-w-0 flex-1 leading-tight">
                    <span lang={l.code} className={cn("block truncate text-[14px] font-semibold", selected ? "text-brand-800" : "text-slate-800")}>{tr(l.label)}</span>
                    <span className="block truncate text-[11.5px] text-slate-500" lang="en">{l.english}</span>
                  </span>
                  {selected && <Check className="h-4 w-4 shrink-0 text-brand-600" aria-hidden />}
                </li>
              );
            })}
          </ul>
        </div>,
        document.body,
      )}
    </div>
  );
}
