"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";
import { Menu } from "lucide-react";

/**
 * The public navigation on small screens. The header lives in the layout, which stays mounted across client
 * navigations, so the menu closes itself when the page changes (and on a click outside).
 */
export function PublicMobileMenu({ items, label }: { items: { href: string; label: string }[]; label: string }) {
  const ref = useRef<HTMLDetailsElement>(null);
  const pathname = usePathname();

  useEffect(() => {
    ref.current?.removeAttribute("open");
  }, [pathname]);

  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      if (ref.current?.open && !ref.current.contains(e.target as Node)) ref.current.removeAttribute("open");
    };
    document.addEventListener("pointerdown", onDown);
    return () => document.removeEventListener("pointerdown", onDown);
  }, []);

  return (
    <details ref={ref} className="relative md:hidden">
      <summary className="flex cursor-pointer list-none items-center rounded-md p-2 text-slate-600 hover:bg-slate-100 [&::-webkit-details-marker]:hidden" aria-label={label}>
        <Menu className="h-5 w-5" />
      </summary>
      <nav className="absolute right-0 mt-2 flex w-56 flex-col rounded-xl border border-slate-200 bg-white p-2 text-sm font-medium text-slate-700 shadow-xl">
        {items.map((item) => (
          <Link key={item.href} href={item.href} onClick={() => ref.current?.removeAttribute("open")} className="rounded-md px-3 py-2 hover:bg-slate-50">{item.label}</Link>
        ))}
      </nav>
    </details>
  );
}
