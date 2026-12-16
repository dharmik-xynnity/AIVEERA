import { getTr } from "@/lib/i18n/server";
import Link from "next/link";
import { Flag } from "lucide-react";
import { ActionButton } from "@/components/ActionButton";
import { Badge, EmptyState, PageHeader } from "@/components/ui";
import { requireSuperAdmin } from "@/lib/auth/session";
import { getDb } from "@/lib/db/store";
import { effectiveStatus } from "@/lib/certificate/status";
import { formatDateTime } from "@/lib/utils";
import { updateFraudAction } from "../actions";
import { FraudTriagePanel } from "@/components/ai/AiPanels";
import { agentAvailable } from "@/lib/ai/agents";

export async function generateMetadata() {
  return { title: (await getTr())("Fraud reports") };
}

const TONE = { open: "red", investigating: "amber", resolved: "green", dismissed: "slate" } as const;

export default async function FraudPage() {
  const tr = await getTr();
  await requireSuperAdmin();
  const db = await getDb();
  const reports = db.fraudReports;
  const aiTriage = agentAvailable(db, "fraud-triage");
  return (
    <div>
      <PageHeader title={tr("Abuse & fraud reports")} description={tr("Reports submitted by verifiers about suspicious certificates or issuers.")} />
      {!reports.length ? <div className="card"><EmptyState icon={Flag} title={tr("No reports")} /></div> : (
        <div className="space-y-4">
          {reports.map((r) => {
            const cert = db.certificates.find((c) => c.certificateNumber === r.certificateNumber);
            const org = cert ? db.organizations.find((o) => o.id === cert.organizationId) : null;
            return (
              <div key={r.id} className="card card-body">
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge tone={TONE[r.status]} dot>{r.status}</Badge>
                      <span className="font-semibold text-slate-900">{r.reason}</span>
                      <span className="text-xs text-slate-500">· {formatDateTime(r.createdAt)}</span>
                    </div>
                    <p className="mt-2 text-sm text-slate-700">{r.details}</p>
                    <p className="mt-2 text-xs text-slate-500">
                      {tr("Certificate {0}", <Link href={`/admin/certificates?q=${r.certificateNumber}`} className="mono text-brand-700 hover:underline">{r.certificateNumber}</Link>)}
                      {cert ? <>{" "}{tr("· {0} · {1} · status {2}", cert.recipientName, org?.name, <b>{effectiveStatus(cert)}</b>)}</> : <> · <b className="text-red-600">{tr("not found in system")}</b></>}
                      {tr("· reporter {0} {1} · {2}", r.reporterName ?? tr("anonymous"), r.reporterEmail && `<${r.reporterEmail}>`, r.ipAddress)}
                    </p>
                    {r.resolution && <p className="mt-2 rounded bg-slate-50 p-2 text-xs text-slate-600">{tr("Resolution: {0}", r.resolution)}</p>}
                    {aiTriage && <FraudTriagePanel reportId={r.id} />}
                  </div>
                  <div className="flex flex-wrap gap-1">
                    {r.status === "open" && <ActionButton action={updateFraudAction.bind(null, r.id, "investigating")}>{tr("Investigate")}</ActionButton>}
                    {r.status !== "resolved" && <ActionButton className="btn-primary btn-sm" action={updateFraudAction.bind(null, r.id, "resolved")} promptText="Resolution notes:">{tr("Resolve")}</ActionButton>}
                    {r.status !== "dismissed" && r.status !== "resolved" && <ActionButton action={updateFraudAction.bind(null, r.id, "dismissed")} promptText="Reason for dismissal:">{tr("Dismiss")}</ActionButton>}
                    {org && <Link href={`/admin/organizations/${org.id}`} className="btn-secondary btn-sm">{tr("Issuer")}</Link>}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
