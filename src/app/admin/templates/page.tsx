import { getTr } from "@/lib/i18n/server";
import { isBuiltinPlan } from "@/lib/services/plans";
import Link from "next/link";
import { Layers, Plus, Search, Star } from "lucide-react";
import { Badge, EmptyState, PageHeader, Pagination, StatCard, Tabs } from "@/components/ui";
import { TemplateThumb } from "@/components/certificate/TemplateThumb";
import { requireSuperAdmin } from "@/lib/auth/session";
import { SAMPLE_DATA } from "@/lib/certificate/canvas-utils";
import { LIBRARY_CATEGORIES } from "@/lib/certificate/library-types";
import { libraryDb, sortLibrary } from "@/lib/services/template-library";
import { PAGE_FORMAT_GROUPS, pageFormat } from "@/lib/certificate/library-types";
import { formatDate } from "@/lib/utils";
import { LibraryCardActions } from "./LibraryCardActions";
import { PerPageSelect } from "@/components/ui/client";
import { agentAvailable } from "@/lib/ai/agents";

export async function generateMetadata() {
  return { title: (await getTr())("Template library") };
}

const PER_PAGE_OPTIONS = ["10", "20", "30", "50", "100", "all"] as const;
const DEFAULT_PER_PAGE = "30";

export default async function TemplateLibraryPage({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const tr = await getTr();
  await requireSuperAdmin();
  const sp = await searchParams;
  const db = await libraryDb();
  const aiTagging = agentAvailable(db, "template-tagger");
  const all = db.platformTemplates ?? [];
  const status = (["published", "draft", "archived"] as const).find((s) => s === sp.status) ?? "all";
  const category = sp.category ?? "";
  const q = (sp.q ?? "").trim().toLowerCase();
  const size = PAGE_FORMAT_GROUPS.find((g) => g === sp.size) ?? "";
  const sizeOf = (t: { canvas: { width: number; height: number } }) => pageFormat(t.canvas.width, t.canvas.height);

  const counts = {
    all: all.filter((t) => t.status !== "archived").length,
    published: all.filter((t) => t.status === "published").length,
    draft: all.filter((t) => t.status === "draft").length,
    archived: all.filter((t) => t.status === "archived").length,
  };
  const categories = [...new Set([...LIBRARY_CATEGORIES, ...all.map((t) => t.category)])];
  const filtered = sortLibrary(all.filter((t) =>
    (status === "all" ? t.status !== "archived" : t.status === status) &&
    (!category || t.category === category) &&
    (!size || sizeOf(t) === size) &&
    (!q || `${t.name} ${t.category} ${t.description}`.toLowerCase().includes(q)),
  ));
  const per = PER_PAGE_OPTIONS.find((o) => o === sp.per) ?? DEFAULT_PER_PAGE;
  const pageSize = per === "all" ? Math.max(1, filtered.length) : Number(per);
  const pages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const page = Math.min(pages, Math.max(1, Number(sp.page) || 1));
  const rows = filtered.slice((page - 1) * pageSize, page * pageSize);

  const href = (patch: Record<string, string | null>) => {
    const p = new URLSearchParams();
    const merged = { status: status === "all" ? null : status, category: category || null, size: size || null, q: sp.q || null, per: per === DEFAULT_PER_PAGE ? null : per, page: null, ...patch };
    for (const [k, v] of Object.entries(merged)) if (v) p.set(k, v);
    const s = p.toString();
    return `/admin/templates${s ? `?${s}` : ""}`;
  };
  // template access is set in the built-in tiers; added plans count as the tier they are placed at (Admin → Plans)
  const plans = db.plans.filter((p) => isBuiltinPlan(p.id)).map((p) => ({ id: p.id, name: p.name }));
  const types = db.categories.filter((c) => c.active).map((c) => ({ slug: c.slug, name: c.name }));
  const planName = (id: string) => db.plans.find((p) => p.id === id)?.name ?? id;
  const data = { ...SAMPLE_DATA, organizationName: "Your Organization", organizationLogo: null };

  return (
    <div>
      <PageHeader
        title={tr("Template library")}
        description={tr("Default certificate designs offered to every organization. Published designs appear in each organization's Studio; organizations get their own editable copy, so changes here never alter their saved templates or issued certificates.")}
        actions={<Link href="/admin/templates/new" className="btn-primary"><Plus className="h-4 w-4" />{" "}{tr("New library template")}</Link>}
      />

      <div className="mb-5 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label={tr("Published")} value={counts.published} hint={tr("Visible to all organizations")} />
        <StatCard label={tr("Drafts")} value={counts.draft} hint={tr("Only visible to administrators")} />
        <StatCard label={tr("Featured")} value={all.filter((t) => t.featured && t.status === "published").length} hint={tr("Shown first in the gallery")} />
        <StatCard label={tr("Categories")} value={new Set(all.filter((t) => t.status === "published").map((t) => t.category)).size} hint={tr("Gallery groupings")} />
      </div>

      <div className="card mb-5">
        <div className="px-4 pt-1 [&>div]:mb-0">
        <Tabs active={status} tabs={[
          { key: "all", label: tr("All"), href: href({ status: null }), count: counts.all },
          { key: "published", label: tr("Published"), href: href({ status: "published" }), count: counts.published },
          { key: "draft", label: tr("Drafts"), href: href({ status: "draft" }), count: counts.draft },
          { key: "archived", label: tr("Archived"), href: href({ status: "archived" }), count: counts.archived },
        ]} />
        </div>
        <div className="flex flex-wrap items-center gap-2 px-4 py-3">
          <form className="relative w-full sm:w-72" action="/admin/templates">
            {status !== "all" && <input type="hidden" name="status" value={status} />}
            {category && <input type="hidden" name="category" value={category} />}
            {size && <input type="hidden" name="size" value={size} />}
            {per !== DEFAULT_PER_PAGE && <input type="hidden" name="per" value={per} />}
            <Search className="pointer-events-none absolute top-1/2 left-2.5 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input name="q" defaultValue={sp.q ?? ""} className="input pl-8" placeholder={tr("Search by name, category or description")} aria-label={tr("Search library")} />
          </form>
          <div className="flex flex-wrap gap-1">
            <Link href={href({ category: null })} className={`rounded-full px-2.5 py-1 text-xs font-medium ${!category ? "bg-brand-600 text-white" : "bg-slate-100 text-slate-600 hover:bg-slate-200"}`}>{tr("All categories")}</Link>
            {categories.map((c) => (
              <Link key={c} href={href({ category: c })} className={`rounded-full px-2.5 py-1 text-xs font-medium ${category === c ? "bg-brand-600 text-white" : "bg-slate-100 text-slate-600 hover:bg-slate-200"}`}>
                {tr(c)} <span className={category === c ? "text-brand-100" : "text-slate-400"}>{all.filter((t) => t.category === c && t.status !== "archived").length}</span>
              </Link>
            ))}
          </div>
          <div className="flex w-full flex-wrap items-center gap-1 border-t border-slate-100 pt-2">
            <span className="mr-1 text-xs font-medium text-slate-500">{tr("Size")}</span>
            <Link href={href({ size: null })} className={`rounded-md px-2 py-1 text-xs font-medium ${!size ? "bg-slate-900 text-white" : "text-slate-600 hover:bg-slate-100"}`}>{tr("All sizes")}</Link>
            {PAGE_FORMAT_GROUPS.filter((g) => all.some((t) => sizeOf(t) === g)).map((g) => (
              <Link key={g} href={href({ size: g })} className={`rounded-md px-2 py-1 text-xs font-medium ${size === g ? "bg-slate-900 text-white" : "text-slate-600 hover:bg-slate-100"}`}>
                {tr(g)} <span className={size === g ? "text-slate-300" : "text-slate-400"}>{all.filter((t) => sizeOf(t) === g && t.status !== "archived").length}</span>
              </Link>
            ))}
            <div className="ml-auto">
              <PerPageSelect value={per} options={PER_PAGE_OPTIONS.map((o) => ({ value: o, label: o === "all" ? tr("All") : o, href: href({ per: o === DEFAULT_PER_PAGE ? null : o }) }))} />
            </div>
          </div>
        </div>
      </div>

      {rows.length === 0 ? (
        <div className="card"><EmptyState icon={Layers} title={tr("No templates match")} description={tr("Try another filter, or create a new library template.")} action={<Link href="/admin/templates/new" className="btn-primary">{tr("New library template")}</Link>} /></div>
      ) : (
        <div className="grid gap-5 md:grid-cols-2 2xl:grid-cols-3">
          {rows.map((t) => (
            <div key={t.id} className="card flex flex-col">
              <Link href={`/admin/templates/${t.id}`} className="relative block rounded-t-lg bg-slate-100 p-4 transition hover:bg-slate-200/70">
                <TemplateThumb canvas={t.canvas} data={data} frameClassName="rounded shadow ring-1 ring-slate-900/5" />
                {t.featured && <span className="absolute top-2 left-2 flex items-center gap-1 rounded-full bg-amber-500 px-2 py-0.5 text-[10px] font-semibold text-white shadow"><Star className="h-3 w-3" />{" "}{tr("Featured")}</span>}
              </Link>
              <div className="flex items-start justify-between gap-3 p-4">
                <div className="min-w-0">
                  <Link href={`/admin/templates/${t.id}`} className="font-semibold text-slate-900 hover:text-brand-700">{t.name}</Link>
                  <p className="mt-0.5 text-xs text-slate-500">{tr("{0} · {1} · v{2} · updated {3}", tr(t.category), tr(sizeOf(t)), t.version, formatDate(t.updatedAt))}</p>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    <Badge tone={t.status === "published" ? "green" : t.status === "draft" ? "amber" : "slate"} dot>{t.status === "published" ? tr("Published") : t.status === "draft" ? tr("Draft") : tr("Archived")}</Badge>
                    <Badge tone={t.minPlan === "free" ? "blue" : "violet"}>{t.minPlan === "free" ? tr("All plans") : `${planName(t.minPlan)}+`}</Badge>
                    {t.builtinKey ? <Badge tone="slate">{tr("Built-in")}</Badge> : <Badge tone="slate">{tr("Custom")}</Badge>}
                  </div>
                </div>
                <LibraryCardActions
                  t={{ id: t.id, name: t.name, description: t.description, category: t.category, type: t.type, minPlan: t.minPlan, featured: t.featured, status: t.status }}
                  categories={categories} types={types} plans={plans} aiTagging={aiTagging}
                />
              </div>
            </div>
          ))}
        </div>
      )}
      {pages > 1 && <div className="mt-5"><Pagination page={page} pages={pages} total={filtered.length} pageSize={pageSize} makeHref={(p) => href({ page: String(p) })} /></div>}
    </div>
  );
}
