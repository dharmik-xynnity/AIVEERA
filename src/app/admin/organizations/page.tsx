import { getTr } from "@/lib/i18n/server";
import Link from "next/link";
import { Badge, OrgAvatar, PageHeader, Alert } from "@/components/ui";
import { ActionButton } from "@/components/ActionButton";
import { requireSuperAdmin } from "@/lib/auth/session";
import { getDb } from "@/lib/db/store";
import { getPlan } from "@/lib/services/plans";
import { formatDate } from "@/lib/utils";
import { setOrgStatusAction } from "../actions";

export async function generateMetadata() {
  return { title: (await getTr())("Organizations") };
}

const TONE = { verified: "green", pending: "amber", suspended: "red", rejected: "slate" } as const;

export default async function AdminOrgs({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const tr = await getTr();
  const sp = await searchParams;
  await requireSuperAdmin();
  const db = await getDb();
  const q = (sp.q ?? "").toLowerCase();
  const orgs = db.organizations
    .filter((o) => !sp.status || o.verificationStatus === sp.status)
    .filter((o) => !q || `${o.name} ${o.email} ${o.orgCode}`.toLowerCase().includes(q))
    .sort((a, b) => (a.verificationStatus === "pending" ? -1 : b.verificationStatus === "pending" ? 1 : a.name.localeCompare(b.name)));
  return (
    <div>
      <PageHeader title={tr("Organizations")} description={tr("Approve, reject or suspend certificate providers. Only verified organizations can publicly issue certificates.")} />
      {sp.deleted && <Alert tone="green" className="mb-4">{tr("“{0}” and its data were deleted. Its certificate numbers are retired and will not be reused.", sp.deleted)}</Alert>}
      <form className="mb-4 flex flex-wrap gap-2">
        <input name="q" defaultValue={sp.q} className="input max-w-xs" placeholder={tr("Search name, email, org ID…")} />
        <select name="status" defaultValue={sp.status ?? ""} className="input max-w-[180px]">
          <option value="">{tr("All statuses")}</option>
          {["pending", "verified", "suspended", "rejected"].map((s) => <option key={s} value={s}>{tr(s)}</option>)}
        </select>
        <button className="btn-secondary">{tr("Filter")}</button>
      </form>
      <div className="card overflow-x-auto">
        <table className="table">
          <thead><tr><th>{tr("Organization")}</th><th>{tr("Org ID")}</th><th>{tr("Plan")}</th><th>{tr("Status")}</th><th className="text-right">{tr("Certificates")}</th><th className="text-right">{tr("Users")}</th><th>{tr("Registered")}</th><th className="text-right">{tr("Actions")}</th></tr></thead>
          <tbody>
            {orgs.map((o) => (
              <tr key={o.id}>
                <td>
                  <Link href={`/admin/organizations/${o.id}`} className="flex items-center gap-3">
                    <OrgAvatar name={o.name} logo={o.logo} size={32} />
                    <span><span className="block font-medium text-slate-900 hover:text-brand-700">{o.name}</span><span className="text-xs text-slate-500">{o.email}</span></span>
                  </Link>
                </td>
                <td className="mono text-xs">{o.orgCode}</td>
                <td><Badge tone="blue">{getPlan(db, o).name}</Badge></td>
                <td><Badge tone={TONE[o.verificationStatus]} dot>{o.verificationStatus}</Badge></td>
                <td className="text-right">{db.certificates.filter((c) => c.organizationId === o.id).length}</td>
                <td className="text-right">{db.users.filter((u) => u.organizationId === o.id).length}</td>
                <td className="text-xs">{formatDate(o.createdAt)}</td>
                <td>
                  <div className="flex justify-end gap-1">
                    {o.verificationStatus !== "verified" && <ActionButton className="btn-primary btn-sm" action={setOrgStatusAction.bind(null, o.id, "verified")} confirmText={`Approve ${o.name} as a verified issuer?`}>{tr("Approve")}</ActionButton>}
                    {o.verificationStatus === "pending" && <ActionButton className="btn-secondary btn-sm" action={setOrgStatusAction.bind(null, o.id, "rejected")} promptText="Reason for rejection (shown to the organization):">{tr("Reject")}</ActionButton>}
                    {o.verificationStatus === "verified" && <ActionButton className="btn-secondary btn-sm text-red-600" action={setOrgStatusAction.bind(null, o.id, "suspended")} promptText="Reason for suspension:">{tr("Suspend")}</ActionButton>}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
