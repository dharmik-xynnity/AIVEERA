import { getTr } from "@/lib/i18n/server";
import Link from "next/link";
import { notFound } from "next/navigation";
import { FilePlus2 } from "lucide-react";
import { DescriptionList, PageHeader, StatusBadge } from "@/components/ui";
import { requireOrgSession } from "@/lib/auth/session";
import { getDb } from "@/lib/db/store";
import { effectiveStatus } from "@/lib/certificate/status";
import { formatDate } from "@/lib/utils";
import { RecipientDialog } from "../RecipientDialog";

export async function generateMetadata() {
  return { title: (await getTr())("Recipient") };
}

export default async function RecipientDetail({ params }: { params: Promise<{ id: string }> }) {
  const tr = await getTr();
  const { id } = await params;
  const { org } = await requireOrgSession("recipients.manage");
  const db = await getDb();
  const r = db.recipients.find((x) => x.id === id && x.organizationId === org.id);
  if (!r) notFound();
  const certs = db.certificates.filter((c) => c.recipientId === r.id).sort((a, b) => (a.issuedAt < b.issuedAt ? 1 : -1));
  const groups = (db.recipientGroups ?? []).filter((g) => g.organizationId === org.id && g.recipientIds.includes(r.id));
  return (
    <div>
      <PageHeader
        breadcrumb={[{ label: tr("Recipients"), href: "/app/recipients" }, { label: r.name }]}
        title={r.name}
        description={r.email ?? undefined}
        actions={<><RecipientDialog recipient={r} /><Link href={`/app/certificates/new?recipients=${r.id}`} className="btn-primary"><FilePlus2 className="h-4 w-4" />{" "}{tr("Issue certificate")}</Link></>}
      />
      <div className="grid gap-6 lg:grid-cols-3">
        <div className="card card-body">
          <DescriptionList cols={1} items={[
            { label: tr("Email"), value: r.email ?? "—" }, { label: tr("Phone"), value: r.phone ?? "—" }, { label: tr("External ID"), value: r.externalId ?? "—" },
            { label: tr("Department"), value: r.department ?? "—" }, { label: tr("Course / program"), value: r.program ?? "—" },
            { label: tr("Groups"), value: groups.length ? groups.map((g) => g.name).join(", ") : "—" },
            { label: tr("Recipient since"), value: formatDate(r.createdAt) },
          ]} />
        </div>
        <div className="card overflow-hidden lg:col-span-2">
          <div className="card-header"><h2 className="card-title">{tr("Certificate history ({0})", certs.length)}</h2></div>
          <table className="table">
            <thead><tr><th>{tr("Certificate")}</th><th>{tr("Issued")}</th><th>{tr("Expires")}</th><th>{tr("Status")}</th><th className="text-right">{tr("Verifications")}</th></tr></thead>
            <tbody>
              {certs.map((c) => (
                <tr key={c.id}>
                  <td><Link href={`/app/certificates/${c.id}`} className="font-medium hover:text-brand-700">{c.title}</Link><p className="mono text-xs text-slate-500">{c.certificateNumber}</p></td>
                  <td className="text-xs">{formatDate(c.issuedAt)}</td>
                  <td className="text-xs">{c.expiresAt ? formatDate(c.expiresAt) : tr("Never")}</td>
                  <td><StatusBadge status={effectiveStatus(c)} /></td>
                  <td className="text-right">{c.verificationCount}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
