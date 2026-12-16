import Link from "next/link";
import { Trash2 } from "lucide-react";
import { Badge, EmptyState, PageHeader } from "@/components/ui";
import { requireSuperAdmin } from "@/lib/auth/session";
import { getTr } from "@/lib/i18n/server";
import { DELETED_ITEM_TYPES, listDeletedItemsPage } from "@/lib/services/deleted-items";
import { formatDateTime } from "@/lib/utils";
import { EraseOrgButton, RestoreItemButton } from "./DeletedActions";

export const metadata = { title: "Deleted items" };

const PAGE_SIZE = 25;

export default async function AdminDeletedItemsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string>>;
}) {
  await requireSuperAdmin();
  const tr = await getTr();
  const sp = await searchParams;
  const activeType = sp.type ?? "";
  const page = Math.max(1, Number(sp.page ?? "1") || 1);
  const { items, total, totalAll, counts } = await listDeletedItemsPage({
    filterTable: activeType || undefined,
    page,
    pageSize: PAGE_SIZE,
  });
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const pageHref = (nextPage: number) =>
    activeType ? `/admin/deleted?type=${activeType}&page=${nextPage}` : `/admin/deleted?page=${nextPage}`;

  return (
    <div>
      <PageHeader
        title={tr("Deleted items")}
        description={tr("Soft-deleted records across the platform. Restore a record in one click, or remove a deleted organization from restore and anonymize its logs.")}
      />

      <div className="mb-4 flex flex-wrap gap-1.5">
        <Link
          href="/admin/deleted"
          className={!activeType ? "rounded-md bg-ink px-3 py-1.5 text-xs font-semibold text-white" : "rounded-md border border-line bg-white px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50"}
        >
          {tr("All")} <span className="ml-1 tabular-nums opacity-70">{totalAll}</span>
        </Link>
        {DELETED_ITEM_TYPES.filter((t) => (counts[t.table] ?? 0) > 0 || t.table === activeType).map((t) => (
          <Link
            key={t.table}
            href={`/admin/deleted?type=${t.table}`}
            className={activeType === t.table ? "rounded-md bg-ink px-3 py-1.5 text-xs font-semibold text-white" : "rounded-md border border-line bg-white px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50"}
          >
            {tr(t.label)} <span className="ml-1 tabular-nums opacity-70">{counts[t.table] ?? 0}</span>
          </Link>
        ))}
      </div>

      <div className="card overflow-hidden">
        <div className="table-wrap">
          {items.length === 0 ? (
            <EmptyState
              icon={Trash2}
              title={tr("No deleted items")}
              description={tr("Soft-deleted records will appear here until they are restored or purged by retention.")}
            />
          ) : (
            <table className="table">
              <thead>
                <tr>
                  <th>{tr("Type")}</th>
                  <th>{tr("Item")}</th>
                  <th>{tr("Organization")}</th>
                  <th>{tr("Deleted at")}</th>
                  <th className="text-right">{tr("Actions")}</th>
                </tr>
              </thead>
              <tbody>
                {items.map((item) => (
                  <tr key={`${item.table}:${item.id}`}>
                    <td><Badge tone="slate">{tr(item.typeLabel)}</Badge></td>
                    <td>
                      <p className="font-medium text-slate-900">{item.title}</p>
                      {item.detail && <p className="text-xs text-slate-500">{item.detail}</p>}
                    </td>
                    <td className="text-xs text-slate-600">{item.organizationName ?? item.organizationId ?? tr("Platform")}</td>
                    <td className="text-xs text-slate-600">{formatDateTime(item.deletedAt)}</td>
                    <td>
                      <div className="flex flex-wrap justify-end gap-2">
                        <RestoreItemButton table={item.table} id={item.id} title={item.title} />
                        {item.table === "organizations" && (
                          <EraseOrgButton orgId={item.id} orgName={item.title} />
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
        {totalPages > 1 && (
          <div className="flex items-center justify-between border-t border-line px-4 py-3 text-xs text-slate-600">
            <span>{tr("Page {0} of {1}", page, totalPages)}</span>
            <div className="flex gap-2">
              {page > 1 && (
                <Link href={pageHref(page - 1)} className="btn-secondary btn-sm">{tr("Previous")}</Link>
              )}
              {page < totalPages && (
                <Link href={pageHref(page + 1)} className="btn-secondary btn-sm">{tr("Next")}</Link>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
