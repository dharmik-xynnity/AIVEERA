import { getTr } from "@/lib/i18n/server";
import Link from "next/link";
import { ClipboardCheck, FileSpreadsheet } from "lucide-react";
import { Alert, EmptyState, PageHeader } from "@/components/ui";
import { requireOrgSession } from "@/lib/auth/session";
import { getDb } from "@/lib/db/store";
import { approvalPolicy, batchLabel, certificateLabel, pendingBatches, pendingCertificates, requesterName } from "@/lib/services/approvals";
import { hasPermission } from "@/lib/auth/rbac";
import { formatDateTime } from "@/lib/utils";
import { ApprovalDecision } from "./ApprovalDecision";

export async function generateMetadata() {
  return { title: (await getTr())("Approvals") };
}

/** Approval queue (AV-75): single certificates and bulk batches that wait for a second person. */
export default async function ApprovalsPage() {
  const tr = await getTr();
  const { user, org } = await requireOrgSession("certificates.approve");
  const db = await getDb();
  const policy = approvalPolicy(org);
  const singles = pendingCertificates(db, org.id).sort((a, b) => (a.approval?.requestedAt ?? "").localeCompare(b.approval?.requestedAt ?? ""));
  const batches = pendingBatches(db, org.id);
  const template = (id: string) => db.templates.find((t) => t.id === id)?.name ?? "—";

  return (
    <div>
      <PageHeader
        title={tr("Approvals")}
        description={tr("Certificates wait here until someone other than the requester approves them. Nothing is issued or emailed before that.")}
        actions={hasPermission(user, "org.manage") ? <Link href="/app/settings/approvals" className="btn-secondary">{tr("Approval settings")}</Link> : undefined}
      />
      {policy.mode === "off" && (
        <Alert tone="blue" className="mb-6" title={tr("Approval is switched off")}>
          {tr("Certificates are issued straight away. Requests made before it was switched off still wait here.")}
        </Alert>
      )}

      <div className="card mb-6 overflow-hidden">
        <div className="card-header"><h2 className="card-title">{tr("Bulk batches")}</h2></div>
        <table className="table">
          <thead><tr><th>{tr("Batch")}</th><th>{tr("Certificates")}</th><th>{tr("Requested by")}</th><th>{tr("Requested")}</th><th /></tr></thead>
          <tbody>
            {batches.map(({ job, pending }) => {
              const approved = job.approval?.decision === "approved";
              return (
                <tr key={job.id}>
                  <td>
                    <Link href={`/app/bulk/${job.id}`} className="font-medium text-slate-900 hover:underline">{template(job.templateId)}</Link>
                    <p className="mono text-xs text-slate-500">{job.id}</p>
                    <Link href={`/app/certificates?batch=${job.id}`} className="text-xs text-brand-700 hover:underline">{tr("View certificates")}</Link>
                  </td>
                  <td className="tabular-nums">
                    {pending.length}
                    {approved && <p className="text-xs text-amber-700">{tr("Approved; issuing stopped before it finished.")}</p>}
                    {job.options.sendEmail && <p className="text-xs text-slate-500">{tr("Emailed after approval")}</p>}
                  </td>
                  <td className="text-sm">{requesterName(db, job.approval!)}</td>
                  <td className="text-xs text-slate-500">{formatDateTime(job.approval!.requestedAt)}</td>
                  <td className="text-right">
                    <ApprovalDecision kind="batch" id={job.id} label={batchLabel(db, job)} ownRequest={job.approval!.requestedBy === user.id} resume={approved} />
                  </td>
                </tr>
              );
            })}
            {!batches.length && <tr><td colSpan={5}><EmptyState icon={FileSpreadsheet} title={tr("No batches waiting")} /></td></tr>}
          </tbody>
        </table>
      </div>

      <div className="card overflow-hidden">
        <div className="card-header"><h2 className="card-title">{tr("Certificates")}</h2></div>
        <table className="table">
          <thead><tr><th>{tr("Certificate")}</th><th>{tr("Template")}</th><th>{tr("Requested by")}</th><th>{tr("Requested")}</th><th /></tr></thead>
          <tbody>
            {singles.map((c) => (
              <tr key={c.id}>
                <td>
                  <Link href={`/app/certificates/${c.id}`} className="mono font-medium text-slate-900 hover:underline">{c.certificateNumber}</Link>
                  <p className="text-sm text-slate-700">{c.recipientName}{c.recipientEmail ? ` · ${c.recipientEmail}` : ""}</p>
                  <p className="text-xs text-slate-500">{c.title}</p>
                  {c.replacesId && <p className="text-xs text-violet-700">{tr("Replacement certificate")}</p>}
                  {c.approval?.sendEmail && c.recipientEmail && <p className="text-xs text-slate-500">{tr("Emailed after approval")}</p>}
                </td>
                <td className="text-sm">{template(c.templateId)}</td>
                <td className="text-sm">{requesterName(db, c.approval!)}</td>
                <td className="text-xs text-slate-500">{formatDateTime(c.approval!.requestedAt)}</td>
                <td className="text-right">
                  <ApprovalDecision kind="certificate" id={c.id} label={certificateLabel(c)} ownRequest={c.approval!.requestedBy === user.id} />
                </td>
              </tr>
            ))}
            {!singles.length && <tr><td colSpan={5}><EmptyState icon={ClipboardCheck} title={tr("No certificates waiting")} /></td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}
