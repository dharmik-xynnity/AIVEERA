import { getTr } from "@/lib/i18n/server";
import Link from "next/link";
import { CircleCheck, Clock, PenLine } from "lucide-react";
import { Alert, EmptyState, PageHeader } from "@/components/ui";
import { CertificateSvg } from "@/components/certificate/CertificateSvg";
import { requireOrgSession } from "@/lib/auth/session";
import { getDb } from "@/lib/db/store";
import { hasPermission } from "@/lib/auth/rbac";
import { toRenderData } from "@/lib/certificate/render-data";
import { orgSignatories, pendingFor, signatoriesOfUser, waitingCertificates } from "@/lib/services/signatures";
import type { Certificate } from "@/lib/types";
import { formatDateTime } from "@/lib/utils";
import { IssueSignedButton, SignatoryActions, SignForm } from "./SignatureForms";
import { signAction } from "./actions";

export async function generateMetadata() {
  return { title: (await getTr())("Signatures") };
}

/** Groups certificates by bulk batch; certificates issued on their own are a group each. */
function groups(certs: Certificate[]) {
  const map = new Map<string, Certificate[]>();
  for (const c of certs) map.set(c.batchId ?? c.id, [...(map.get(c.batchId ?? c.id) ?? []), c]);
  return [...map.values()];
}

/**
 * Signatures (AV-77): certificates that wait for the signed-in person's signature, and, for people who issue
 * certificates, everything that waits for a signatory, with reminders and replacing an unavailable signatory.
 */
export default async function SignaturesPage() {
  const tr = await getTr();
  const { user, org } = await requireOrgSession();
  const db = await getDb();
  const mine = signatoriesOfUser(db, user.id, org.id);
  const manage = hasPermission(user, "certificates.issue");
  const all = orgSignatories(db, org.id);
  const waiting = manage ? waitingCertificates(db, org.id) : [];
  const stuck = waiting.filter((c) => c.signatures!.every((s) => s.status === "signed"));
  const template = (id: string) => db.templates.find((t) => t.id === id)?.name ?? "—";

  return (
    <div>
      <PageHeader
        title={tr("Signatures")}
        description={tr("Certificates with signature slots are issued once every signatory has signed.")}
        actions={hasPermission(user, "org.manage") ? <Link href="/app/settings/signatories" className="btn-secondary">{tr("Manage signatories")}</Link> : undefined}
      />

      {mine.map((signatory) => {
        const pending = pendingFor(db, signatory);
        return (
          <div key={signatory.id} className="mb-6">
            <h2 className="mb-3 text-lg font-semibold text-slate-900">{tr("Waiting for your signature as {0}", signatory.designation || signatory.name)}</h2>
            {!pending.length && <div className="card"><EmptyState icon={CircleCheck} title={tr("Nothing to sign")} description={tr("You are told by email and here when a certificate needs your signature.")} /></div>}
            {groups(pending).map((group) => {
              const first = group[0];
              return (
                <div key={first.batchId ?? first.id} className="card mb-4 grid gap-6 p-5 lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
                  <div>
                    <p className="text-sm font-semibold text-slate-900">
                      {group.length > 1 ? tr("{0} certificates · {1}", group.length, template(first.templateId)) : `${first.certificateNumber} · ${first.recipientName}`}
                    </p>
                    <p className="mb-3 text-xs text-slate-500">{first.title}{group.length > 1 ? ` · ${tr("preview of the first one")}` : ""}</p>
                    <div className="overflow-hidden rounded-lg border border-slate-200">
                      <CertificateSvg design={first.design} data={toRenderData(first, org)} />
                    </div>
                    {group.length > 1 && (
                      <details className="mt-3 text-sm text-slate-600">
                        <summary className="cursor-pointer font-medium">{tr("Recipients")}</summary>
                        <ul className="mt-2 max-h-48 space-y-0.5 overflow-y-auto text-xs">
                          {group.map((c) => <li key={c.id}><span className="mono">{c.certificateNumber}</span> · {c.recipientName}</li>)}
                        </ul>
                      </details>
                    )}
                    <ul className="mt-3 space-y-1 text-xs text-slate-600">
                      {first.signatures!.map((s) => (
                        <li key={s.id} className="flex items-center gap-1.5">
                          {s.status === "signed" ? <CircleCheck className="h-3.5 w-3.5 text-emerald-600" /> : <Clock className="h-3.5 w-3.5 text-amber-600" />}
                          {s.name}{s.designation ? ` · ${s.designation}` : ""}{s.status === "signed" ? ` · ${formatDateTime(s.signedAt)}` : ""}
                        </li>
                      ))}
                    </ul>
                  </div>
                  <SignForm action={signAction} certIds={group.map((c) => c.id)} signatoryId={signatory.id} saved={signatory.signatureImage} count={group.length} />
                </div>
              );
            })}
          </div>
        );
      })}

      {manage && (
        <>
          {stuck.length > 0 && (
            <Alert tone="amber" className="mb-6" title={tr("{0} signed certificate(s) are not issued yet", stuck.length)} action={<IssueSignedButton certIds={stuck.map((c) => c.id)} />}>
              {tr("Every signatory has signed, but the plan's certificate limit was reached. Issue them once the limit allows.")}
            </Alert>
          )}
          <div className="card overflow-hidden">
            <div className="card-header"><h2 className="card-title">{tr("Waiting for signatories")}</h2></div>
            <table className="table">
              <thead><tr><th>{tr("Signatory")}</th><th>{tr("Certificates")}</th><th>{tr("Requested")}</th><th>{tr("Last reminder")}</th><th /></tr></thead>
              <tbody>
                {all.map((signatory) => {
                  const certs = pendingFor(db, signatory);
                  if (!certs.length) return null;
                  const entries = certs.map((c) => c.signatures!.find((s) => s.signatoryId === signatory.id && s.status === "pending")!);
                  const oldest = entries.map((e) => e.requestedAt).sort()[0];
                  const last = entries.map((e) => e.lastReminderAt).filter((t): t is string => !!t).sort().at(-1);
                  return (
                    <tr key={signatory.id}>
                      <td>
                        <p className="font-medium text-slate-900">{signatory.name}</p>
                        <p className="text-xs text-slate-500">{signatory.designation}{signatory.active ? "" : ` · ${tr("inactive")}`}</p>
                      </td>
                      <td className="tabular-nums">
                        {certs.length}
                        <p className="text-xs text-slate-500">{certs.slice(0, 3).map((c) => c.certificateNumber).join(", ")}{certs.length > 3 ? " …" : ""}</p>
                      </td>
                      <td className="text-xs text-slate-500">{formatDateTime(oldest)}</td>
                      <td className="text-xs text-slate-500">{last ? formatDateTime(last) : "—"}</td>
                      <td className="text-right">
                        <SignatoryActions
                          signatory={{ id: signatory.id, name: signatory.name }}
                          certIds={[]}
                          others={all.filter((o) => o.id !== signatory.id && o.active).map((o) => ({ id: o.id, name: o.name, designation: o.designation }))}
                        />
                      </td>
                    </tr>
                  );
                })}
                {!all.some((s) => pendingFor(db, s).length) && (
                  <tr><td colSpan={5}><EmptyState icon={PenLine} title={tr("No certificate waits for a signature")} /></td></tr>
                )}
              </tbody>
            </table>
          </div>
        </>
      )}

      {!mine.length && !manage && (
        <div className="card"><EmptyState icon={PenLine} title={tr("You are not a signatory")} description={tr("An administrator can add you under Settings → Signatories.")} /></div>
      )}
    </div>
  );
}
