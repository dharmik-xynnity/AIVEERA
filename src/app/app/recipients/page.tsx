import { getTr } from "@/lib/i18n/server";
import Link from "next/link";
import { Search, UserRound } from "lucide-react";
import { EmptyState, PageHeader, Pagination } from "@/components/ui";
import { requireOrgSession } from "@/lib/auth/session";
import { getDb } from "@/lib/db/store";
import { effectiveStatus } from "@/lib/certificate/status";
import { formatDate, paginate } from "@/lib/utils";
import { DirectoryTools } from "./DirectoryTools";
import { GroupsPanel } from "./GroupsPanel";
import { RecipientDialog } from "./RecipientDialog";

export async function generateMetadata() {
  return { title: (await getTr())("Recipients") };
}

export default async function RecipientsPage({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const tr = await getTr();
  const sp = await searchParams;
  const { org } = await requireOrgSession("recipients.manage");
  const db = await getDb();
  const view = sp.view === "groups" ? "groups" : "people";
  const q = (sp.q ?? "").toLowerCase();
  const people = db.recipients
    .filter((r) => r.organizationId === org.id)
    .sort((a, b) => a.name.localeCompare(b.name));
  const groups = (db.recipientGroups ?? [])
    .filter((g) => g.organizationId === org.id)
    .sort((a, b) => a.name.localeCompare(b.name));
  const certsBy = new Map<string, { total: number; active: number; last: string }>();
  for (const c of db.certificates) {
    if (c.organizationId !== org.id) continue;
    const e = certsBy.get(c.recipientId) ?? { total: 0, active: 0, last: "" };
    e.total++;
    if (effectiveStatus(c) === "valid") e.active++;
    if (c.issuedAt > e.last) e.last = c.issuedAt;
    certsBy.set(c.recipientId, e);
  }
  const list = people
    .filter((r) => !q || `${r.name} ${r.email ?? ""} ${r.externalId ?? ""} ${r.program ?? ""}`.toLowerCase().includes(q));
  const page = paginate(list, Number(sp.page ?? 1), 25);
  return (
    <div>
      <PageHeader title={tr("Recipients")} description={tr("Everyone your organization has certified, and the groups you can issue to together.")} actions={view === "people" ? <RecipientDialog /> : undefined} />
      <div className="mb-4 inline-flex rounded-lg border border-line bg-white p-1 shadow-[0_1px_2px_rgba(16,24,40,0.04)]">
        <Link href="/app/recipients" className={view === "people" ? "rounded-md bg-ink px-3 py-1.5 text-xs font-semibold text-white" : "rounded-md px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50"}>{tr("People {0}", <span className="ml-1 tabular-nums opacity-70">{people.length}</span>)}</Link>
        <Link href="/app/recipients?view=groups" className={view === "groups" ? "rounded-md bg-ink px-3 py-1.5 text-xs font-semibold text-white" : "rounded-md px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50"}>{tr("Groups {0}", <span className="ml-1 tabular-nums opacity-70">{groups.length}</span>)}</Link>
      </div>
      {view === "groups" ? (
        <GroupsPanel
          groups={groups.map((g) => ({ id: g.id, name: g.name, description: g.description, recipientIds: g.recipientIds, childGroupIds: g.childGroupIds ?? [] }))}
          people={people.map((r) => ({ id: r.id, name: r.name, email: r.email }))}
        />
      ) : (
      <div className="card overflow-hidden">
        <form className="toolbar">
          <div className="relative min-w-[240px] flex-1 lg:max-w-sm">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input name="q" defaultValue={sp.q} className="input pl-8" placeholder={tr("Search name, email, ID or program")} />
          </div>
          <button className="btn-secondary">{tr("Search")}</button>
          {sp.q && <Link href="/app/recipients" className="btn-ghost">{tr("Reset")}</Link>}
          <span className="ml-auto text-xs text-slate-500 tabular-nums">{tr("{0} recipients", list.length.toLocaleString("en-US"))}</span>
        </form>
        {page.items.length === 0 ? (
          <EmptyState icon={UserRound} title={tr("No recipients")} description={tr("Recipients are created automatically when you issue certificates.")} />
        ) : (
          <DirectoryTools rows={page.items.map((r) => {
            const stats = certsBy.get(r.id);
            return {
              id: r.id,
              name: r.name,
              email: r.email,
              externalId: r.externalId,
              detail: [r.department, r.program].filter(Boolean).join(" · "),
              total: stats?.total ?? 0,
              active: stats?.active ?? 0,
              last: stats?.last ? formatDate(stats.last) : "",
            };
          })} />
        )}
        <Pagination page={page.page} pages={page.pages} total={page.total} pageSize={25} makeHref={(p) => `?q=${encodeURIComponent(sp.q ?? "")}&page=${p}`} />
      </div>
      )}
    </div>
  );
}
