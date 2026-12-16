import { getTr } from "@/lib/i18n/server";
import Link from "next/link";
import { Lock, Search, Star } from "lucide-react";
import { EmptyState, PageHeader, Pagination } from "@/components/ui";
import { TemplateThumb } from "@/components/certificate/TemplateThumb";
import { requireOrgSession } from "@/lib/auth/session";
import { SAMPLE_DATA } from "@/lib/certificate/canvas-utils";
import { libraryDb, libraryForOrg } from "@/lib/services/template-library";
import { PAGE_FORMAT_GROUPS, pageFormat } from "@/lib/certificate/library-types";
import { LayoutTemplate } from "lucide-react";

export async function generateMetadata() {
  return { title: (await getTr())("Template library") };
}

const PAGE_SIZE = 24;
const ORDER = ["Awards", "Classic", "Modern", "Corporate", "Academic", "Events", "Minimal", "Music", "Dance", "Sports", "Athletics", "Swimming", "Cultural", "Training", "Internship", "Workshops", "Membership", "Workplace", "Volunteering"];

export default async function OrgTemplateLibrary({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const tr = await getTr();
  const sp = await searchParams;
  const { org } = await requireOrgSession("templates.manage");
  const db = await libraryDb();
  const library = libraryForOrg(db, org);
  const categories = [...new Set(library.map((t) => t.category))].sort((a, b) => (ORDER.indexOf(a) + 1 || 99) - (ORDER.indexOf(b) + 1 || 99));
  const category = sp.category ?? "";
  const q = (sp.q ?? "").trim().toLowerCase();
  const size = PAGE_FORMAT_GROUPS.find((g) => g === sp.size) ?? "";
  const sizeOf = (t: (typeof library)[number]) => pageFormat(t.canvas.width, t.canvas.height);
  const sizes = PAGE_FORMAT_GROUPS.filter((g) => library.some((t) => sizeOf(t) === g));
  const items = library.filter((t) => (!category || t.category === category) && (!size || sizeOf(t) === size) && (!q || `${t.name} ${t.category} ${t.description}`.toLowerCase().includes(q)));
  const data = { ...SAMPLE_DATA, organizationName: org.name, organizationLogo: org.logo };
  // paginate: every card renders a full certificate preview
  const pages = Math.max(1, Math.ceil(items.length / PAGE_SIZE));
  const pageNo = Math.min(pages, Math.max(1, Number(sp.page) || 1));
  const rows = items.slice((pageNo - 1) * PAGE_SIZE, pageNo * PAGE_SIZE);
  const href = (c: string | null, sz: string | null = size || null) => {
    const p = new URLSearchParams();
    if (c) p.set("category", c);
    if (sz) p.set("size", sz);
    if (sp.q) p.set("q", sp.q);
    const s = p.toString();
    return `/app/templates/library${s ? `?${s}` : ""}`;
  };
  return (
    <div>
      <PageHeader
        title={tr("Template library")}
        description={tr("{0} professionally designed certificates, ready to brand with your logo and fields. Using a design creates your own editable copy.", library.length)}
        breadcrumb={[{ label: tr("Templates"), href: "/app/templates" }, { label: tr("Library") }]}
        actions={<Link href="/app/templates/new" className="btn-secondary">{tr("Start from blank")}</Link>}
      />
      <div className="card mb-5 flex flex-wrap items-center gap-2 px-4 py-3">
        <form className="relative w-full sm:w-72" action="/app/templates/library">
          {category && <input type="hidden" name="category" value={category} />}
          {size && <input type="hidden" name="size" value={size} />}
          <Search className="pointer-events-none absolute top-1/2 left-2.5 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input name="q" defaultValue={sp.q ?? ""} className="input pl-8" placeholder={tr("Search designs, e.g. award, navy, diploma")} aria-label={tr("Search templates")} />
        </form>
        <div className="flex flex-wrap gap-1">
          <Link href={href(null)} className={`rounded-full px-2.5 py-1 text-xs font-medium ${!category ? "bg-brand-600 text-white" : "bg-slate-100 text-slate-600 hover:bg-slate-200"}`}>{tr("All {0}", <span className={!category ? "text-brand-100" : "text-slate-400"}>{library.length}</span>)}</Link>
          {categories.map((c) => (
            <Link key={c} href={href(c)} className={`rounded-full px-2.5 py-1 text-xs font-medium ${category === c ? "bg-brand-600 text-white" : "bg-slate-100 text-slate-600 hover:bg-slate-200"}`}>
              {tr(c)} <span className={category === c ? "text-brand-100" : "text-slate-400"}>{library.filter((t) => t.category === c).length}</span>
            </Link>
          ))}
        </div>
        <div className="flex w-full flex-wrap items-center gap-1 border-t border-slate-100 pt-2">
          <span className="mr-1 text-xs font-medium text-slate-500">{tr("Size")}</span>
          <Link href={href(category || null, null)} className={`rounded-md px-2 py-1 text-xs font-medium ${!size ? "bg-slate-900 text-white" : "text-slate-600 hover:bg-slate-100"}`}>{tr("All sizes")}</Link>
          {sizes.map((g) => (
            <Link key={g} href={href(category || null, g)} className={`rounded-md px-2 py-1 text-xs font-medium ${size === g ? "bg-slate-900 text-white" : "text-slate-600 hover:bg-slate-100"}`}>
              {tr(g)} <span className={size === g ? "text-slate-300" : "text-slate-400"}>{library.filter((t) => sizeOf(t) === g && (!category || t.category === category)).length}</span>
            </Link>
          ))}
        </div>
      </div>
      {items.length === 0 ? (
        <div className="card"><EmptyState icon={LayoutTemplate} title={tr("No designs match")} description={tr("Try a different search or category.")} /></div>
      ) : (
        <div className="grid gap-5 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
          {rows.map((t) => (
            <div key={t.id} className="card flex flex-col overflow-hidden">
              <div className="relative bg-slate-100 p-3">
                <TemplateThumb canvas={t.canvas} data={data} frameClassName={`rounded shadow ring-1 ring-slate-900/5 ${t.locked ? "opacity-60" : ""}`} />
                {t.featured && <span className="absolute top-2 left-2 flex items-center gap-1 rounded-full bg-amber-500 px-2 py-0.5 text-[10px] font-semibold text-white shadow"><Star className="h-3 w-3" />{" "}{tr("Featured")}</span>}
                {t.isNew && <span className="absolute top-2 right-2 rounded-full bg-brand-600 px-2 py-0.5 text-[10px] font-semibold text-white shadow">{tr("New")}</span>}
              </div>
              <div className="mt-auto flex items-center justify-between gap-3 p-3">
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold text-slate-900">{t.name}</p>
                  <p className="truncate text-xs text-slate-500">{t.description || t.category} · {sizeOf(t)}</p>
                </div>
                {t.locked ? (
                  <Link href="/app/settings/billing" className="btn-secondary btn-sm shrink-0" title={tr("Available on the {0} plan", t.minPlanName)}><Lock className="h-3.5 w-3.5" /> {t.minPlanName}</Link>
                ) : (
                  <Link href={`/app/templates/new?from=${t.id}`} className="btn-primary btn-sm shrink-0">{tr("Use design")}</Link>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
      {pages > 1 && (
        <div className="mt-5">
          <Pagination page={pageNo} pages={pages} total={items.length} pageSize={PAGE_SIZE} makeHref={(n) => {
            const p = new URLSearchParams();
            if (category) p.set("category", category);
            if (size) p.set("size", size);
            if (sp.q) p.set("q", sp.q);
            p.set("page", String(n));
            return `/app/templates/library?${p.toString()}`;
          }} />
        </div>
      )}
    </div>
  );
}
