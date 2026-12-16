import { getTr } from "@/lib/i18n/server";
import Link from "next/link";
import { FileText, Mail } from "lucide-react";
import { LegalContent, legalSections } from "@/components/LegalContent";
import { formatDate } from "@/lib/utils";
import type { LegalDocument } from "@/lib/services/legal";

/** A published legal document (terms, privacy): title band, "On this page" navigation, the document. */
export async function LegalPage({ doc, fallbackTitle, emptyText, supportEmail }: { doc: LegalDocument | null; fallbackTitle: string; emptyText: string; supportEmail: string }) {
  const tr = await getTr();
  const sections = doc ? legalSections(doc.content) : [];
  const other = doc?.kind === "privacy" ? { href: "/terms", label: "Terms & Conditions" } : { href: "/privacy", label: "Privacy Policy" };
  return (
    <>
      <section className="border-b border-line bg-canvas">
        <div className="mk-container py-14 sm:py-16">
          <p className="mk-eyebrow">{tr("Legal")}</p>
          <h1 className="mt-3 text-4xl font-semibold tracking-tight text-balance text-slate-900 sm:text-5xl">{doc?.title ?? tr(fallbackTitle)}</h1>
          {doc && (
            <div className="mt-5 flex flex-wrap items-center gap-2 text-[13px] text-slate-500">
              <span className="badge bg-white text-slate-700 ring-line">{tr("Version {0}", doc.version)}</span>
              <span>{tr("Effective {0}", formatDate(doc.publishedAt, true))}</span>
            </div>
          )}
        </div>
      </section>
      <section className="mk-container py-12 sm:py-16">
        {!doc ? (
          <div className="mk-card mx-auto max-w-xl p-10 text-center">
            <span className="mk-icon mx-auto"><FileText className="h-5 w-5" /></span>
            <p className="mt-4 text-slate-600">{tr(emptyText)}</p>
          </div>
        ) : (
          <div className="grid gap-12 lg:grid-cols-[240px_1fr]">
            <aside className="hidden lg:block">
              <div className="sticky top-24 space-y-6">
                {sections.length > 0 && (
                  <nav aria-label={tr("On this page")}>
                    <p className="eyebrow">{tr("On this page")}</p>
                    <ul className="mt-3 space-y-1 border-l border-line">
                      {sections.map((s) => (
                        <li key={s.id}>
                          <a href={`#${s.id}`} className="-ml-px block border-l border-transparent py-1 pl-3 text-[13px] text-slate-500 hover:border-brand-600 hover:text-slate-900">{s.text}</a>
                        </li>
                      ))}
                    </ul>
                  </nav>
                )}
                <div className="mk-card p-4 text-[13px]">
                  <p className="font-semibold text-slate-900">{tr("Questions?")}</p>
                  <a href={`mailto:${supportEmail}`} className="mt-1 flex items-center gap-1.5 text-brand-700 hover:underline"><Mail className="h-3.5 w-3.5" />{supportEmail}</a>
                  <Link href={other.href} className="mt-3 block text-slate-500 hover:text-slate-900">{tr(other.label)} →</Link>
                </div>
              </div>
            </aside>
            <article className="min-w-0 max-w-3xl">
              <LegalContent content={doc.content} skipTitle className="text-[15px] leading-7" />
            </article>
          </div>
        )}
      </section>
    </>
  );
}
