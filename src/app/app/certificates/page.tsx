import { getTr } from "@/lib/i18n/server";
import Link from "next/link";
import { Download, FileBadge, FilePlus2, Search, SlidersHorizontal, X } from "lucide-react";
import { Alert, EmptyState, PageHeader, Pagination, StatusBadge, Tabs } from "@/components/ui";
import { requireOrgSession } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/rbac";
import { getDb } from "@/lib/db/store";
import { effectiveStatus } from "@/lib/certificate/status";
import { filterCertificates, filtersFromParams } from "@/lib/services/search";
import { formatDate, paginate } from "@/lib/utils";
import { RowActions } from "./RowActions";

export async function generateMetadata() {
  return { title: (await getTr())("Certificates") };
}

const STATUSES = ["valid", "pending_approval", "pending_signatures", "scheduled", "draft", "expired", "revoked", "replaced", "suspended"];
const PAGE_SIZE = 20;

export default async function CertificatesPage({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const tr = await getTr();
  const sp = await searchParams;
  const { user, org } = await requireOrgSession("certificates.view");
  const db = await getDb();
  const filters = filtersFromParams(sp);
  const all = filterCertificates(db, org.id, filters);
  const page = paginate(all, Number(sp.page ?? 1), PAGE_SIZE);
  const cats = db.categories;
  const catName = (slug: string) => cats.find((c) => c.slug === slug)?.name ?? slug;
  const qs = (over: Record<string, string | number | undefined>) => {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries({ ...sp, ...over })) if (v !== undefined && v !== "") p.set(k, String(v));
    const s = p.toString();
    return s ? `?${s}` : "?";
  };
  const orgCerts = db.certificates.filter((c) => c.organizationId === org.id);
  const counts = Object.fromEntries(STATUSES.map((s) => [s, orgCerts.filter((c) => effectiveStatus(c) === s).length]));
  const advanced = [filters.type, filters.issuedFrom, filters.issuedTo, filters.expiresTo, filters.batch, filters.recipient].filter(Boolean).length;
  const chips = Object.entries(filters).filter(([k, v]) => v && !["sort", "status", "q"].includes(k));
  const perms = { download: hasPermission(user, "certificates.download"), revoke: hasPermission(user, "certificates.revoke") };
  const label: Record<string, string> = { type: "Type", issuedFrom: "Issued from", issuedTo: "Issued to", expiresTo: "Expires before", batch: "Batch", recipient: "Recipient", expiresFrom: "Expires after", org: "Org" };

  return (
    <div>
      <PageHeader
        title={tr("Certificates")}
        description={tr("Search, filter and manage the lifecycle of every certificate your organization has issued.")}
        actions={
          <>
            <a href={`/api/certificates/export${qs({ page: undefined })}`} className="btn-secondary"><Download className="h-4 w-4" />{" "}{tr("Export CSV")}</a>
            {hasPermission(user, "certificates.create") && (
              <Link href="/app/certificates/new" className="btn-primary"><FilePlus2 className="h-4 w-4" />{" "}{tr("New certificate")}</Link>
            )}
          </>
        }
      />
      {sp.deleted && <Alert tone="green" className="mb-4">{tr("Draft deleted. Its certificate ID has been retired and will never be reused.")}</Alert>}

      <Tabs
        active={filters.status ?? "all"}
        tabs={[
          { key: "all", label: tr("All"), href: qs({ status: undefined, page: undefined }), count: orgCerts.length },
          ...STATUSES.map((s) => ({ key: s, label: s[0].toUpperCase() + s.slice(1), href: qs({ status: s, page: undefined }), count: counts[s] })),
        ]}
      />

      <div className="card overflow-hidden">
        <form className="toolbar">
          {filters.status && <input type="hidden" name="status" value={filters.status} />}
          <div className="relative min-w-[220px] flex-1 lg:max-w-sm">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input name="q" defaultValue={filters.q} className="input pl-8" placeholder={tr("Search ID, recipient, email or title")} />
          </div>
          <select name="type" defaultValue={filters.type ?? ""} className="input w-auto min-w-[150px]" aria-label={tr("Certificate type")}>
            <option value="">{tr("All types")}</option>
            {cats.map((c) => <option key={c.slug} value={c.slug}>{tr(c.name)}</option>)}
          </select>
          <details className="group relative">
            <summary className="btn-secondary list-none [&::-webkit-details-marker]:hidden">
              <SlidersHorizontal className="h-4 w-4" />{" "}{tr("Dates")}
              {advanced - (filters.type ? 1 : 0) > 0 && <span className="rounded bg-brand-600 px-1 text-[10px] text-white">{advanced - (filters.type ? 1 : 0)}</span>}
            </summary>
            <div className="absolute left-0 z-20 mt-2 grid w-[300px] grid-cols-2 gap-3 rounded-lg border border-line bg-white p-3 shadow-xl">
              <div><label className="label">{tr("Issued from")}</label><input type="date" name="issuedFrom" defaultValue={filters.issuedFrom} className="input" /></div>
              <div><label className="label">{tr("Issued to")}</label><input type="date" name="issuedTo" defaultValue={filters.issuedTo} className="input" /></div>
              <div className="col-span-2"><label className="label">{tr("Expires before")}</label><input type="date" name="expiresTo" defaultValue={filters.expiresTo} className="input" /></div>
              <button className="btn-primary col-span-2">{tr("Apply dates")}</button>
            </div>
          </details>
          <select name="sort" defaultValue={filters.sort ?? "created_desc"} className="input w-auto" aria-label={tr("Sort")}>
            <option value="created_desc">{tr("Newest first")}</option>
            <option value="created_asc">{tr("Oldest first")}</option>
            <option value="issued_desc">{tr("Issue date")}</option>
            <option value="verifications">{tr("Most verified")}</option>
            <option value="name">{tr("Recipient A–Z")}</option>
          </select>
          <button className="btn-secondary">{tr("Apply")}</button>
          {(chips.length > 0 || filters.q) && <Link href={filters.status ? `?status=${filters.status}` : "/app/certificates"} className="btn-ghost">{tr("Reset")}</Link>}
          <span className="ml-auto text-xs text-slate-500 tabular-nums">{tr("{0} certificates", all.length.toLocaleString("en-US"))}</span>
        </form>
        {chips.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 border-b border-line bg-slate-50/60 px-4 py-2 text-xs">
            <span className="text-slate-500">{tr("Active filters:")}</span>
            {chips.map(([k, v]) => (
              <Link key={k} href={qs({ [k]: undefined, page: undefined })} className="badge bg-white text-slate-700 ring-line-strong hover:ring-slate-400">
                {label[k] ?? k}: {k === "type" ? catName(String(v)) : String(v)} <X className="h-3 w-3" />
              </Link>
            ))}
          </div>
        )}

        {page.items.length === 0 ? (
          <EmptyState icon={FileBadge} title={tr("No certificates match")} description={tr("Try a different search, status or date range.")} />
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>{tr("Certificate ID")}</th>
                  <th>{tr("Recipient")}</th>
                  <th className="hidden 2xl:table-cell">{tr("Type")}</th>
                  <th>{tr("Issued")}</th>
                  <th>{tr("Expires")}</th>
                  <th>{tr("Status")}</th>
                  <th className="text-right">{tr("Verifs.")}</th>
                  <th className="w-10"><span className="sr-only">{tr("Actions")}</span></th>
                </tr>
              </thead>
              <tbody>
                {page.items.map((c) => {
                  const st = effectiveStatus(c);
                  return (
                    <tr key={c.id}>
                      <td><Link href={`/app/certificates/${c.id}`} className="mono font-medium text-brand-700 hover:underline">{c.certificateNumber}</Link></td>
                      <td>
                        <Link href={`/app/certificates/${c.id}`} className="block max-w-[260px] truncate font-medium text-slate-900 hover:text-brand-700">{c.recipientName}</Link>
                        <p className="max-w-[260px] truncate text-xs text-slate-500">{c.title}</p>
                      </td>
                      <td className="hidden text-slate-600 2xl:table-cell">{catName(c.type)}</td>
                      <td className="tabular-nums">{formatDate(c.issuedAt)}</td>
                      <td className="tabular-nums">{c.expiresAt ? formatDate(c.expiresAt) : <span className="text-slate-400">—</span>}</td>
                      <td><StatusBadge status={st} /></td>
                      <td className="text-right font-medium tabular-nums">{c.verificationCount.toLocaleString("en-US")}</td>
                      <td className="text-right">
                        <RowActions
                          perms={perms}
                          cert={{ id: c.id, certificateNumber: c.certificateNumber, recipientName: c.recipientName, status: st, verificationUrl: c.verificationUrl, hasEmail: Boolean(c.recipientEmail) }}
                        />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        <Pagination page={page.page} pages={page.pages} total={page.total} pageSize={PAGE_SIZE} makeHref={(p) => qs({ page: p })} />
      </div>
    </div>
  );
}
