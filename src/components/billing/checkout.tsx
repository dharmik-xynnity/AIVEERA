"use client";

import { useTr } from "#tr";
import { useState, useTransition } from "react";
import { Loader2, Tag, X } from "lucide-react";
import { confirmDialog } from "@/components/ui/dialogs";
import type { Quote } from "@/lib/services/ledger";
import { cn, formatDate, formatMoney } from "@/lib/utils";

type Tr = ReturnType<typeof useTr>;

/** The lines of a price: list price, discount, unused time, GST, total. */
export function quoteRows(q: Quote, tr: Tr) {
  const rows: { label: string; value: string; strong?: boolean }[] = [{ label: tr("Price"), value: formatMoney(q.subtotal, q.currency) }];
  if (q.discount) rows.push({ label: q.couponCode ? tr("Discount ({0})", q.couponCode) : tr("Discount"), value: formatMoney(-q.discount, q.currency) });
  if (q.credit) rows.push({ label: tr("Unused time of your current plan"), value: formatMoney(-q.credit, q.currency) });
  for (const l of q.taxLines) rows.push({ label: l.name, value: formatMoney(l.amount, q.currency) });
  rows.push({ label: tr("Total"), value: formatMoney(q.total, q.currency), strong: true });
  return rows;
}

/** Shows what will be charged and asks to go ahead. */
export function reviewPayment(tr: Tr, opts: { title: string; message?: string; quote: Quote; prorated?: boolean; confirmLabel: string }) {
  const notes: string[] = [];
  if (opts.prorated) notes.push(tr("Your subscription changes now: you are charged the difference for the rest of the current period, with these rates."));
  if (opts.quote.startsAt) notes.push(tr("The new plan starts on {0}, when your current period ends.", formatDate(opts.quote.startsAt.slice(0, 10))));
  return confirmDialog({ title: opts.title, message: opts.message, rows: quoteRows(opts.quote, tr), note: notes.join(" ") || undefined, confirmLabel: opts.confirmLabel });
}

/** "Have a discount code?" — checked as soon as it is applied; the price shows the discount when paying. */
export function CouponField({ value, onChange, check, scope }: {
  value: string | null;
  onChange: (code: string | null) => void;
  check: (code: string) => Promise<{ label?: string; scope?: string; error?: string }>;
  /** what the field is shown for, to warn about codes for something else */
  scope: "plans" | "credits";
}) {
  const tr = useTr();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [state, setState] = useState<{ label?: string; error?: string } | null>(null);
  const [pending, start] = useTransition();
  if (value) {
    return (
      <p className="flex flex-wrap items-center gap-2 text-sm">
        <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-2.5 py-1 font-medium text-emerald-800 ring-1 ring-emerald-200">
          <Tag className="h-3.5 w-3.5" aria-hidden />{value}{state?.label ? ` · ${state.label}` : ""}
        </span>
        <button type="button" className="inline-flex items-center gap-1 text-xs text-slate-500 hover:text-slate-800" onClick={() => { onChange(null); setState(null); setText(""); }}>
          <X className="h-3.5 w-3.5" aria-hidden />{tr("Remove code")}
        </button>
      </p>
    );
  }
  if (!open) return <button type="button" className="text-sm font-medium text-brand-700 hover:underline" onClick={() => setOpen(true)}>{tr("Have a discount code?")}</button>;
  return (
    <form className="flex flex-wrap items-start gap-2" onSubmit={(e) => {
      e.preventDefault();
      const code = text.trim().toUpperCase();
      if (!code) return;
      start(async () => {
        const r = await check(code);
        if (r.error) return setState({ error: r.error });
        if (r.scope && r.scope !== "all" && r.scope !== scope) return setState({ error: r.scope === "plans" ? "This code is for plans only." : "This code is for AI credit top-ups." });
        setState({ label: r.label });
        onChange(code);
      });
    }}>
      <label className="sr-only" htmlFor={`coupon-${scope}`}>{tr("Discount code")}</label>
      <input id={`coupon-${scope}`} className="input h-9 w-48 uppercase" value={text} onChange={(e) => { setText(e.target.value); setState(null); }} placeholder={tr("Discount code")} maxLength={32} autoComplete="off" />
      <button className="btn-secondary h-9" disabled={pending || !text.trim()}>{pending ? <Loader2 className="h-4 w-4 animate-spin" /> : null}{tr("Apply")}</button>
      {state?.error && <p role="alert" className={cn("w-full text-xs text-red-600")}>{tr.message(state.error)}</p>}
    </form>
  );
}
