import { getTr } from "@/lib/i18n/server";
import { Download } from "lucide-react";
import { ActionButton } from "@/components/ActionButton";
import { PageHeader, Pagination, StatusBadge } from "@/components/ui";
import { requireSuperAdmin } from "@/lib/auth/session";
import { getDb } from "@/lib/db/store";
import { effectiveStatus, isIssued } from "@/lib/certificate/status";
import { filterCertificates, filtersFromParams } from "@/lib/services/search";
import { formatDate, paginate } from "@/lib/utils";
import { adminCertificateAction } from "../actions";

export async function generateMetadata() {
  return { title: (await getTr())("All certificates") };
}

export default async function AdminCertificates({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const tr = await getTr();
  const sp = await searchParams;
  await requireSuperAdmin();
  const db = await getDb();
  const list = filterCertificates(db, null, filtersFromParams(sp)).filter((c) => isIssued(c) || sp.status === c.status);
  const page = paginate(list, Number(sp.page ?? 1), 25);
  const orgName = new Map(db.organizations.map((o) => [o.id, o.name]));
  return (
    <div>
      <PageHeader
        title={tr("Certificate monitoring")}
        description={tr("Search every certificate on the platform. Suspend certificates under investigation or revoke fraudulent ones.")}
        actions={<a href={`/api/certificates/export?${new URLSearchParams(sp)}`} className="btn-secondary"><Download className="h-4 w-4" />{" "}{tr("Export CSV")}</a>}
      />
      <form className="card mb-4 flex flex-wrap items-end gap-3 p-4">
        <div className="min-w-[240px] flex-1"><label className="label text-xs">{tr("Search")}</label><input name="q" defaultValue={sp.q} className="input" placeholder={tr("Certificate ID, recipient, email…")} /></div>
        <div><label className="label text-xs">{tr("Organization")}</label>
          <select name="org" defaultValue={sp.org ?? ""} className="input"><option value="">{tr("All")}</option>{db.organizations.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}</select>
        </div>
        <div><label className="label text-xs">{tr("Status")}</label>
          <select name="status" defaultValue={sp.status ?? ""} className="input"><option value="">{tr("All")}</option>{["valid", "expired", "revoked", "replaced", "suspended", "pending_approval", "pending_signatures", "draft"].map((s) => <option key={s} value={s}>{tr(s)}</option>)}</select>
        </div>
        <button className="btn-primary">{tr("Search")}</button>
      </form>
      <div className="card overflow-x-auto">
        <table className="table">
          <thead><tr><th>{tr("Certificate ID")}</th><th>{tr("Recipient")}</th><th>{tr("Organization")}</th><th>{tr("Issued")}</th><th>{tr("Status")}</th><th className="text-right">{tr("Verifications")}</th><th className="text-right">{tr("Actions")}</th></tr></thead>
          <tbody>
            {page.items.map((c) => {
              const st = effectiveStatus(c);
              return (
                <tr key={c.id}>
                  <td><a href={`/verify/${c.certificateNumber}?s=id`} target="_blank" className="mono text-brand-700 hover:underline" rel="noreferrer">{c.certificateNumber}</a></td>
                  <td><p className="font-medium">{c.recipientName}</p><p className="max-w-[220px] truncate text-xs text-slate-500">{c.title}</p></td>
                  <td className="text-sm">{orgName.get(c.organizationId)}</td>
                  <td className="text-xs">{formatDate(c.issuedAt)}</td>
                  <td><StatusBadge status={st} /></td>
                  <td className="text-right">{c.verificationCount}</td>
                  <td>
                    <div className="flex justify-end gap-1">
                      {c.status === "issued" && <ActionButton action={adminCertificateAction.bind(null, c.id, "suspend")} promptText="Reason for suspension (investigation):">{tr("Suspend")}</ActionButton>}
                      {c.status === "suspended" && <ActionButton action={adminCertificateAction.bind(null, c.id, "reinstate")} confirmText="Reinstate this certificate?">{tr("Reinstate")}</ActionButton>}
                      {["issued", "suspended"].includes(c.status) && <ActionButton className="btn-secondary btn-sm text-red-600" action={adminCertificateAction.bind(null, c.id, "revoke")} promptText="Revocation reason (public):">{tr("Revoke")}</ActionButton>}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <Pagination page={page.page} pages={page.pages} total={page.total} makeHref={(p) => `?${new URLSearchParams({ ...sp, page: String(p) })}`} />
      </div>
    </div>
  );
}
