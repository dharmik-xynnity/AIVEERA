import { getTr } from "@/lib/i18n/server";
import Link from "next/link";
import { Lock } from "lucide-react";
import { Badge, EmptyState, PageHeader } from "@/components/ui";
import { requireOrgSession } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/rbac";
import { getDb } from "@/lib/db/store";
import { hasFeature } from "@/lib/services/plans";
import { formatDateTime } from "@/lib/utils";
import { BulkWizard } from "./BulkWizard";
import { approvalPolicy } from "@/lib/services/approvals";
import { agentAvailable } from "@/lib/ai/agents";

export async function generateMetadata() {
  return { title: (await getTr())("Bulk issuance") };
}

export default async function BulkPage() {
  const tr = await getTr();
  const { user, org } = await requireOrgSession("certificates.create");
  const db = await getDb();
  const enabled = hasFeature(db, org, "bulk");
  const jobs = db.jobs.filter((j) => j.organizationId === org.id).slice(0, 10);
  return (
    <div>
      <PageHeader title={tr("Bulk certificate issuance")} description={tr("Upload CSV or Excel → map fields → validate → preview → generate & issue. Jobs run asynchronously in the background.")} />
      {!enabled ? (
        <div className="card">
          <EmptyState icon={Lock} title={tr("Bulk issuance is a Professional feature")} description={tr("Upgrade your plan to issue hundreds of certificates at once from CSV or Excel.")} action={<Link href="/app/settings/billing" className="btn-primary">{tr("View plans")}</Link>} />
        </div>
      ) : (
        <BulkWizard
          templates={db.templates.filter((t) => t.organizationId === org.id && t.status === "active").map((t) => ({ id: t.id, name: t.name, type: t.type, design: t.design }))}
          categories={db.categories.filter((c) => c.active).map((c) => ({ slug: c.slug, name: c.name }))}
          org={{ name: org.name, logo: org.logo }}
          defaultsIssuer={user.name}
          canIssue={hasPermission(user, "certificates.issue")}
          emailEnabled={hasFeature(db, org, "email_delivery")}
          approval={approvalPolicy(org)}
          ai={{ writing: agentAvailable(db, "certificate-writer"), mapping: agentAvailable(db, "bulk-mapper") }}
        />
      )}
      <div className="card mt-8 overflow-hidden">
        <div className="card-header"><h2 className="card-title">{tr("Recent bulk jobs")}</h2></div>
        <table className="table">
          <thead><tr><th>{tr("Job")}</th><th>{tr("Created")}</th><th>{tr("Status")}</th><th className="text-right">{tr("Succeeded")}</th><th className="text-right">{tr("Failed")}</th><th /></tr></thead>
          <tbody>
            {jobs.map((j) => (
              <tr key={j.id}>
                <td className="mono text-xs">{j.id}</td>
                <td className="text-xs">{formatDateTime(j.createdAt)}</td>
                <td><Badge tone={j.status === "completed" ? "green" : j.status === "failed" ? "red" : "blue"}>{j.status}</Badge></td>
                <td className="text-right">{j.succeeded}</td>
                <td className="text-right">{j.failed}</td>
                <td className="text-right"><Link className="text-sm font-medium text-brand-600" href={`/app/bulk/${j.id}`}>{tr("View →")}</Link></td>
              </tr>
            ))}
            {!jobs.length && <tr><td colSpan={6} className="py-8 text-center text-slate-500">{tr("No bulk jobs yet.")}</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}
