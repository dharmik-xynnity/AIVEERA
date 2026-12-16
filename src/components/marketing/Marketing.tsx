import { getTr } from "@/lib/i18n/server";
import Link from "next/link";
import { ArrowRight, Check, type LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * Building blocks of the public marketing pages. They use the console's design tokens (globals.css: .mk-*, .btn-*,
 * brand / ink / line colors), so every public page shares one look: dark hero, light sections, 12px-radius cards.
 */

/** Dark hero. With `visual` it is a two-column layout (copy left, product illustration right); without, centered. */
export async function MarketingHero({
  eyebrow, title, highlight, description, children, visual, compact,
}: {
  eyebrow: string;
  title: string;
  highlight?: string;
  description: string;
  children?: React.ReactNode;
  visual?: React.ReactNode;
  compact?: boolean;
}) {
  const tr = await getTr();
  const heading = (
    <h1 className={cn("font-semibold tracking-tight text-balance text-white", compact ? "text-4xl sm:text-5xl" : "text-4xl leading-[1.08] sm:text-5xl 2xl:text-6xl")}>
      {tr(title)}
      {highlight && (
        <>
          {" "}
          <span className="bg-gradient-to-r from-brand-300 via-sky-300 to-cyan-300 bg-clip-text text-transparent">{tr(highlight)}</span>
        </>
      )}
    </h1>
  );
  const eyebrowEl = (
    <span className="inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/5 px-3 py-1 text-[11px] font-semibold tracking-[0.14em] text-brand-200 uppercase">
      <span className="h-1.5 w-1.5 rounded-full bg-cyan-300" />
      {tr(eyebrow)}
    </span>
  );
  return (
    <section className="relative isolate overflow-hidden bg-ink text-white">
      <div className="bg-grid absolute inset-0 -z-10 [mask-image:radial-gradient(ellipse_at_top,black_40%,transparent_75%)] opacity-40" />
      <div className="absolute -top-40 left-1/4 -z-10 h-[32rem] w-[32rem] rounded-full bg-brand-600/30 blur-3xl" />
      <div className="absolute -right-24 -bottom-48 -z-10 h-[26rem] w-[26rem] rounded-full bg-cyan-500/15 blur-3xl" />
      {visual ? (
        <div className={cn("mk-container grid items-center gap-12 lg:grid-cols-[1.05fr_1fr]", compact ? "py-16 lg:py-20" : "py-20 lg:py-28")}>
          <div>
            {eyebrowEl}
            <div className="mt-6">{heading}</div>
            <p className="mt-5 max-w-xl text-lg leading-relaxed text-pretty text-slate-300">{tr(description)}</p>
            {children && <div className="mt-8 flex flex-wrap gap-3">{children}</div>}
          </div>
          <div className="relative">
            <div className="absolute -inset-4 -z-10 rounded-3xl bg-gradient-to-tr from-brand-600/30 to-cyan-400/10 blur-2xl" />
            {visual}
          </div>
        </div>
      ) : (
        <div className={cn("mk-container max-w-4xl text-center", compact ? "py-16 lg:py-20" : "py-20 lg:py-28")}>
          {eyebrowEl}
          <div className="mt-6">{heading}</div>
          <p className="mx-auto mt-5 max-w-2xl text-lg leading-relaxed text-pretty text-slate-300">{tr(description)}</p>
          {children && <div className="mt-8 flex flex-wrap justify-center gap-3">{children}</div>}
        </div>
      )}
    </section>
  );
}

/** Primary and secondary hero buttons with the standard sizes. */
export async function HeroActions({ primary, secondary }: { primary: { href: string; label: string }; secondary?: { href: string; label: string } }) {
  const tr = await getTr();
  return (
    <>
      <Link href={primary.href} className="btn-primary btn-lg">{tr(primary.label)}<ArrowRight className="h-4 w-4" /></Link>
      {secondary && <Link href={secondary.href} className="btn-on-dark btn-lg">{tr(secondary.label)}</Link>}
    </>
  );
}

export async function SectionHeading({ eyebrow, title, description, center, className }: { eyebrow?: string; title: string; description?: string; center?: boolean; className?: string }) {
  const tr = await getTr();
  return (
    <div className={cn("max-w-2xl", center && "mx-auto text-center", className)}>
      {eyebrow && <p className="mk-eyebrow">{tr(eyebrow)}</p>}
      <h2 className="mk-title mt-3">{tr(title)}</h2>
      {description && <p className="mk-lead mt-4">{tr(description)}</p>}
    </div>
  );
}

export interface FeatureItem {
  icon: LucideIcon;
  title: string;
  text: string;
}

export async function FeatureGrid({ items, cols = 3, className }: { items: FeatureItem[]; cols?: 2 | 3 | 4; className?: string }) {
  const tr = await getTr();
  return (
    <div className={cn("mt-12 grid gap-5 sm:grid-cols-2", cols === 3 && "lg:grid-cols-3", cols === 4 && "lg:grid-cols-4", className)}>
      {items.map((f) => (
        <div key={f.title} className="mk-card mk-card-hover p-6">
          <span className="mk-icon"><f.icon className="h-5 w-5" /></span>
          <h3 className="mt-5 text-[15px] font-semibold text-slate-900">{tr(f.title)}</h3>
          <p className="mt-2 text-sm leading-relaxed text-slate-500">{tr(f.text)}</p>
        </div>
      ))}
    </div>
  );
}

/** Copy and a compact feature list on one side, a product illustration on the other. */
export async function FeatureSplit({
  id, eyebrow, title, text, items, visual, reverse, tinted,
}: {
  id?: string;
  eyebrow: string;
  title: string;
  text: string;
  items: FeatureItem[];
  visual: React.ReactNode;
  reverse?: boolean;
  tinted?: boolean;
}) {
  const tr = await getTr();
  return (
    <section id={id} className={cn("mk-section scroll-mt-28", tinted && "border-y border-line bg-canvas")}>
      <div className="mk-container grid items-center gap-12 lg:grid-cols-2 lg:gap-16">
        <div className={cn(reverse && "lg:order-2")}>
          <SectionHeading eyebrow={eyebrow} title={title} description={text} />
          <dl className="mt-10 grid gap-x-8 gap-y-7 sm:grid-cols-2">
            {items.map((f) => (
              <div key={f.title} className="flex gap-3.5">
                <span className="mk-icon h-9 w-9"><f.icon className="h-4.5 w-4.5" /></span>
                <div>
                  <dt className="text-sm font-semibold text-slate-900">{tr(f.title)}</dt>
                  <dd className="mt-1 text-[13px] leading-relaxed text-slate-500">{tr(f.text)}</dd>
                </div>
              </div>
            ))}
          </dl>
        </div>
        <div className={cn("relative", reverse && "lg:order-1")}>
          <div className="absolute -inset-6 -z-10 rounded-3xl bg-gradient-to-tr from-brand-100/70 via-transparent to-cyan-100/60 blur-2xl" />
          {visual}
        </div>
      </div>
    </section>
  );
}

/** A row of headline numbers on a light band under a hero. */
export async function StatBand({ items }: { items: [string, string][] }) {
  const tr = await getTr();
  return (
    <section className="border-b border-line bg-white">
      <div className="mk-container grid grid-cols-2 divide-line py-8 sm:py-10 lg:grid-cols-4 lg:divide-x">
        {items.map(([value, label]) => (
          <div key={label} className="px-4 py-3 text-center">
            <p className="text-3xl font-semibold tracking-tight text-slate-900 tabular-nums">{value}</p>
            <p className="mt-1 text-[13px] text-slate-500">{tr(label)}</p>
          </div>
        ))}
      </div>
    </section>
  );
}

/** A checklist (used by solutions and security). */
export async function CheckList({ items, className }: { items: string[]; className?: string }) {
  const tr = await getTr();
  return (
    <ul className={cn("space-y-3", className)}>
      {items.map((p) => (
        <li key={p} className="flex gap-3 text-sm leading-relaxed text-slate-600">
          <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-emerald-50 ring-1 ring-emerald-600/20"><Check className="h-3 w-3 text-emerald-600" /></span>
          {tr(p)}
        </li>
      ))}
    </ul>
  );
}

export async function CtaBanner({ title = "Start issuing verifiable certificates today", text = "Free plan includes 50 certificates per month, public verification and PDF downloads." }: { title?: string; text?: string }) {
  const tr = await getTr();
  return (
    <section className="py-12 sm:py-16">
      <div className="mk-container">
        <div className="relative isolate overflow-hidden rounded-2xl bg-ink px-6 py-14 text-center text-white shadow-[0_30px_80px_-30px_rgba(8,21,52,0.6)] sm:px-16 sm:py-16">
          <div className="bg-grid absolute inset-0 -z-10 opacity-25" />
          <div className="absolute -top-28 right-0 -z-10 h-72 w-72 rounded-full bg-brand-600/40 blur-3xl" />
          <div className="absolute -bottom-28 left-0 -z-10 h-72 w-72 rounded-full bg-cyan-500/20 blur-3xl" />
          <h2 className="mx-auto max-w-2xl text-3xl font-semibold tracking-tight text-balance sm:text-4xl">{tr(title)}</h2>
          <p className="mx-auto mt-4 max-w-xl text-pretty text-slate-300">{tr(text)}</p>
          <div className="mt-8 flex flex-wrap justify-center gap-3">
            <Link href="/register" className="btn-primary btn-lg">{tr("Create free account")}<ArrowRight className="h-4 w-4" /></Link>
            <Link href="/contact" className="btn-on-dark btn-lg">{tr("Talk to sales")}</Link>
          </div>
        </div>
      </div>
    </section>
  );
}
