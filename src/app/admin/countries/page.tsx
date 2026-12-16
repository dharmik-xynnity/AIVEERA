import { getTr } from "@/lib/i18n/server";
import Link from "next/link";
import { Building2, Eye, EyeOff, Globe2, Search } from "lucide-react";
import { PageHeader, Pagination, StatCard } from "@/components/ui";
import { requireSuperAdmin } from "@/lib/auth/session";
import { getDb } from "@/lib/db/store";
import { cn } from "@/lib/utils";
import { AddCountryForm, CountryRow } from "./CountryForms";

export async function generateMetadata() {
  return { title: (await getTr())("Countries") };
}

const PAGE_SIZE = 50;

export default async function CountriesPage({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const tr = await getTr();
  await requireSuperAdmin();
  const sp = await searchParams;
  const db = await getDb();
  const q = (sp.q ?? "").trim().toLowerCase();
  const view = sp.view === "shown" || sp.view === "hidden" || sp.view === "used" ? sp.view : "all";

  const usage = new Map<string, number>();
  for (const o of db.organizations) if (o.country) usage.set(o.country, (usage.get(o.country) ?? 0) + 1);

  const all = [...db.countries].sort((a, b) => a.name.localeCompare(b.name));
  const filtered = all.filter((c) =>
    (!q || c.name.toLowerCase().includes(q) || c.code.toLowerCase() === q)
    && (view === "all" || (view === "shown" && c.active) || (view === "hidden" && !c.active) || (view === "used" && usage.has(c.code))));
  const pages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const page = Math.min(pages, Math.max(1, Number(sp.page) || 1));
  const rows = filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  const href = (over: Record<string, string | undefined>) => {
    const p = new URLSearchParams(Object.entries({ q: sp.q, view: view === "all" ? undefined : view, ...over }).filter(([, v]) => v) as [string, string][]);
    const s = p.toString();
    return s ? `/admin/countries?${s}` : "/admin/countries";
  };

  return (
    <div className="space-y-5">
      <PageHeader title={tr("Countries")} description={tr("The list shown in country dropdowns (registration and organization profiles). Rename, hide or add countries; organizations store the ISO code, so their data stays valid.")} />

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard label={tr("Countries")} value={all.length} icon={Globe2} />
        <StatCard label={tr("Shown in dropdowns")} value={all.filter((c) => c.active).length} icon={Eye} tone="green" />
        <StatCard label={tr("Hidden")} value={all.filter((c) => !c.active).length} icon={EyeOff} tone="slate" />
        <StatCard label={tr("Used by organizations")} value={usage.size} icon={Building2} tone="violet" />
      </div>

      <AddCountryForm />

      <div className="card overflow-hidden">
        <form className="toolbar" action="/admin/countries">
          {view !== "all" && <input type="hidden" name="view" value={view} />}
          <div className="relative min-w-[220px] flex-1 lg:max-w-xs">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input name="q" defaultValue={sp.q ?? ""} className="input pl-8" placeholder={tr("Search name or ISO code…")} aria-label={tr("Search countries")} />
          </div>
          <div className="flex rounded-lg bg-slate-100 p-0.5 text-xs font-medium">
            {(["all", "shown", "hidden", "used"] as const).map((v) => (
              <Link key={v} href={href({ view: v === "all" ? undefined : v, page: undefined })} className={cn("rounded-md px-3 py-1.5 capitalize", view === v ? "bg-white text-slate-900 shadow-sm" : "text-slate-500 hover:text-slate-800")}>
                {v === "used" ? tr("In use") : tr(v)}
              </Link>
            ))}
          </div>
          <span className="ml-auto text-xs text-slate-500">{filtered.length.toLocaleString("en-US")} {filtered.length === 1 ? tr("country") : tr("countries")}</span>
        </form>
        <table className="table">
          <thead><tr><th className="w-20">{tr("Code")}</th><th>{tr("Name")}</th><th className="w-28">{tr("Dropdowns")}</th><th className="w-36 text-right">{tr("Organizations")}</th><th /></tr></thead>
          <tbody>
            {rows.map((c) => <CountryRow key={`${c.code}:${c.name}:${c.active}`} code={c.code} name={c.name} active={c.active} usedBy={usage.get(c.code) ?? 0} />)}
            {!rows.length && <tr><td colSpan={5} className="py-10 text-center text-sm text-slate-500">{tr("No countries match.")}</td></tr>}
          </tbody>
        </table>
      </div>
      {pages > 1 && <Pagination page={page} pages={pages} total={filtered.length} pageSize={PAGE_SIZE} makeHref={(p) => href({ page: String(p) })} />}
    </div>
  );
}
