import { getTr } from "@/lib/i18n/server";
import Link from "next/link";
import { certificateTimeline, certificateVerifications } from "@/lib/db/logs";
import { notFound } from "next/navigation";
import QRCode from "qrcode";
import { ArrowRight, CircleCheck, CircleX, Clock, ExternalLink, Fingerprint, History, PenLine, Replace, ShieldCheck } from "lucide-react";
import { Alert, Badge, DescriptionList, PageHeader, StatusBadge } from "@/components/ui";
import { CertificateSvg } from "@/components/certificate/CertificateSvg";
import { SharePanel } from "@/components/certificate/SharePanel";
import { requireOrgSession } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/rbac";
import { getDb } from "@/lib/db/store";
import { effectiveStatus, isIssued } from "@/lib/certificate/status";
import { canApprove, certificateLabel, needsApproval, requesterName } from "@/lib/services/approvals";
import { ApprovalDecision } from "../../approvals/ApprovalDecision";
import { checkIntegrity } from "@/lib/certificate/integrity";
import { toRenderData } from "@/lib/certificate/render-data";
import { hasFeature, issuanceBlockReason } from "@/lib/services/plans";
import { AUDIT_ACTION_LABELS } from "@/lib/services/audit";
import { appUrl, formatDate, formatDateTime, formatFingerprint, timeAgo } from "@/lib/utils";
import { DetailActions } from "./DetailActions";
import { OpenBadgeDownloads } from "@/components/certificate/OpenBadgeDownloads";
import { pageSize } from "@/lib/certificate/layout";
import { orgSignatories, signatureSlots, slotHints } from "@/lib/services/signatures";
import { CancelSigningButton, IssueSignedButton, SignatoryActions } from "../../signatures/SignatureForms";

export async function generateMetadata() {
  return { title: (await getTr())("Certificate") };
}

const RESULT_TONE = { valid: "green", expired: "amber", revoked: "red", replaced: "violet", suspended: "amber", invalid: "red", not_found: "red" } as const;

export default async function CertificateDetail({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string>> }) {
  const tr = await getTr();
  const { id } = await params;
  const sp = await searchParams;
  const { user, org } = await requireOrgSession("certificates.view");
  const db = await getDb();
  const c = db.certificates.find((x) => x.id === id && x.organizationId === org.id);
  if (!c) notFound();
  const st = effectiveStatus(c);
  const integrity = isIssued(c) ? checkIntegrity(c) : null;
  const template = db.templates.find((t) => t.id === c.templateId);
  const replacement = c.replacedById ? db.certificates.find((x) => x.id === c.replacedById) : null;
  const replaces = c.replacesId ? db.certificates.find((x) => x.id === c.replacesId) : null;
  const [logs, timeline] = await Promise.all([certificateVerifications(c.id), certificateTimeline(c.id, c.certificateNumber)]);
  const qr = await QRCode.toDataURL(`${c.verificationUrl}?s=qr`, { margin: 1, width: 320, errorCorrectionLevel: "M" });
  const cat = db.categories.find((x) => x.slug === c.type)?.name ?? c.type;
  const issuer = c.issuedBy ? db.users.find((u) => u.id === c.issuedBy)?.name : null;
  const creator = db.users.find((u) => u.id === c.createdBy)?.name ?? "API";
  const openBadges = isIssued(c) && hasFeature(db, org, "open_badges") && hasPermission(user, "certificates.download");
  const size = pageSize(c.design);
  const signatories = orgSignatories(db, org.id);
  const manageSigning = c.status === "pending_signatures" && hasPermission(user, "certificates.issue");

  return (
    <div>
      <PageHeader
        breadcrumb={[{ label: tr("Certificates"), href: "/app/certificates" }, { label: c.certificateNumber }]}
        title={
          <span className="flex flex-wrap items-center gap-3">
            <span className="mono text-2xl">{c.certificateNumber}</span>
            <StatusBadge status={st} />
          </span>
        }
        description={`${c.title} · ${c.recipientName}`}
        actions={
          <DetailActions
            cert={{ id: c.id, certificateNumber: c.certificateNumber, recipientName: c.recipientName, status: st, hasEmail: Boolean(c.recipientEmail) }}
            perms={{
              issue: hasPermission(user, "certificates.issue"), edit: hasPermission(user, "certificates.edit_draft"),
              revoke: hasPermission(user, "certificates.revoke"), download: hasPermission(user, "certificates.download"),
            }}
            emailEnabled={hasFeature(db, org, "email_delivery")}
            issueBlocked={c.status === "draft" ? issuanceBlockReason(db, org) : null}
            approvalNeeded={c.status === "draft" && needsApproval(org, { bulk: Boolean(c.batchId), templateId: c.templateId })}
            signers={c.status === "draft" && template ? [...signatureSlots(template.design).keys()].map((id) => signatories.find((s) => s.id === id)?.name ?? "?") : []}
          />
        }
      />

      <div className="mb-6 space-y-3">
        {sp.saved === "issue" && c.status === "issued" && <Alert tone="green" icon={CircleCheck} title={tr("Certificate issued")}>{tr("The certificate is sealed and publicly verifiable.")}</Alert>}
        {c.status === "pending_approval" && c.approval && (
          <Alert
            tone="blue"
            icon={Clock}
            title={tr("Waiting for approval")}
            action={!c.approval.batchId && canApprove(db, user, org.id) ? (
              <ApprovalDecision kind="certificate" id={c.id} label={certificateLabel(c)} ownRequest={c.approval.requestedBy === user.id} />
            ) : undefined}
          >
            {tr("Requested by {0} on {1}. It is not issued, verifiable or emailed until someone else approves it.", requesterName(db, c.approval), formatDateTime(c.approval.requestedAt))}
            {c.approval.batchId && (<> {tr("It is approved with its bulk batch.")} <Link href="/app/approvals" className="font-semibold underline">{tr("Open approvals")}</Link></>)}
          </Alert>
        )}
        {c.status === "pending_signatures" && c.signatures && (
          <Alert
            tone="blue"
            icon={PenLine}
            title={tr("Waiting for signatures")}
            action={manageSigning ? (c.signatures.every((s) => s.status === "signed") ? <IssueSignedButton certIds={[c.id]} /> : <CancelSigningButton certId={c.id} />) : undefined}
          >
            {tr("It is issued, verifiable and emailed once every signatory has signed.")}
            <ul className="mt-3 space-y-2">
              {c.signatures.map((s) => (
                <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-white/70 px-3 py-2">
                  <span className="flex items-center gap-2">
                    {s.status === "signed" ? <CircleCheck className="h-4 w-4 text-emerald-600" /> : <Clock className="h-4 w-4 text-amber-600" />}
                    <span><b>{s.name}</b>{s.designation ? ` · ${s.designation}` : ""}</span>
                    <span className="text-xs text-slate-500">
                      {s.status === "signed" ? tr("Signed {0}", formatDateTime(s.signedAt)) : s.notifiedAt ? tr("Asked {0}", formatDateTime(s.notifiedAt)) : tr("Not asked yet")}
                    </span>
                  </span>
                  {manageSigning && s.status === "pending" && (
                    <SignatoryActions
                      signatory={{ id: s.signatoryId, name: s.name }}
                      certIds={[c.id]}
                      others={signatories.filter((o) => o.active && !c.signatures!.some((x) => x.signatoryId === o.id)).map((o) => ({ id: o.id, name: o.name, designation: o.designation }))}
                    />
                  )}
                </li>
              ))}
            </ul>
          </Alert>
        )}
        {c.status === "draft" && c.approval?.decision === "rejected" && (
          <Alert tone="red" icon={CircleX} title={tr("Approval rejected by {0} on {1}", db.users.find((u) => u.id === c.approval?.decidedBy)?.name ?? "—", formatDateTime(c.approval.decidedAt))}>
            {tr("Comment: {0}", c.approval.comment ?? "—")}
          </Alert>
        )}
        {sp.saved === "draft" && <Alert tone="blue" title={tr("Draft saved")}>{tr("Review the preview, then issue when ready.")}</Alert>}
        {st === "revoked" && (<Alert tone="red" icon={CircleX} title={tr("Revoked {0}", formatDateTime(c.revokedAt))}>
            {tr("Reason: {0} {1}", c.revocationReason, c.revocationPublic ? tr("(shown publicly)") : tr("(private)"))}
          </Alert>)}
        {replacement && (<Alert tone="amber" icon={Replace} title={tr("This certificate has been replaced")}>
            {tr("Active certificate: {0}", <Link href={`/app/certificates/${replacement.id}`} className="mono font-semibold underline">{replacement.certificateNumber}</Link>)}
          </Alert>)}
        {replaces && (<Alert tone="blue" icon={Replace} title={tr("Replacement certificate")}>
            {tr("Replaces {0}", <Link href={`/app/certificates/${replaces.id}`} className="mono font-semibold underline">{replaces.certificateNumber}</Link>)}
          </Alert>)}
        {c.status === "suspended" && <Alert tone="amber" title={tr("Suspended by platform administrator")}>{c.suspendedReason}</Alert>}
      </div>

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
        <div className="space-y-6">
          <div className="card overflow-hidden">
            <div className="bg-slate-100 p-5">
              <div id="certificate-artwork" className="overflow-hidden rounded-md shadow-xl ring-1 ring-slate-900/5">
                <CertificateSvg design={c.design} data={c.signatures?.length ? toRenderData(c, org) : { ...toRenderData(c, org), signatures: slotHints(db, org.id, c.design) }} />
              </div>
            </div>
            {openBadges && (
              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 px-5 py-3">
                <p className="text-xs text-slate-500">{tr("Open Badges 3.0 credential: verifiable by wallets and validators without contacting AIVEERA.")}</p>
                <OpenBadgeDownloads certificateNumber={c.certificateNumber} badge={size.w === size.h} />
              </div>
            )}
          </div>

          <div className="card">
            <div className="card-header"><h2 className="card-title">{tr("Certificate information")}</h2></div>
            <div className="card-body">
              <DescriptionList
                items={[
                  { label: tr("Recipient"), value: c.recipientName },
                  { label: tr("Recipient email"), value: c.recipientEmail ?? "—" },
                  { label: tr("Recipient ID"), value: c.recipientExternalId ?? "—" },
                  { label: tr("Certificate type"), value: cat },
                  { label: tr("Title"), value: c.title },
                  { label: tr("Course / program"), value: c.courseName ?? "—" },
                  { label: tr("Duration"), value: c.courseDuration ?? "—" },
                  { label: tr("Grade"), value: c.grade ?? "—" },
                  { label: tr("Credential level"), value: c.credentialLevel ?? "—" },
                  { label: tr("Issuer"), value: `${c.issuerName}${c.issuerDesignation ? ` · ${c.issuerDesignation}` : ""}` },
                  { label: tr("Issue date"), value: formatDate(c.issuedAt, true) },
                  { label: tr("Expiration"), value: c.expiresAt ? formatDate(c.expiresAt, true) : tr("No expiration") },
                  { label: tr("Template"), value: template ? <Link className="text-brand-700 hover:underline" href={`/app/templates/${template.id}`}>{template.name}</Link> : "—" },
                  { label: tr("Created by"), value: `${creator} · ${formatDateTime(c.createdAt)}` },
                  { label: tr("Issued by"), value: issuer ? `${issuer} · ${formatDateTime(c.issuedTimestamp)}` : "—" },
                  ...(c.status !== "pending_signatures" && c.signatures?.length
                    ? [{ label: tr("Signed by"), value: c.signatures.map((s) => `${s.name}${s.designation ? ` (${s.designation})` : ""} · ${formatDateTime(s.signedAt)}`).join("; ") }]
                    : []),
                  ...(c.approval?.decision === "approved"
                    ? [{ label: tr("Approved by"), value: `${db.users.find((u) => u.id === c.approval?.decidedBy)?.name ?? "—"} · ${formatDateTime(c.approval.decidedAt)}${c.approval.comment ? ` · ${c.approval.comment}` : ""}` }]
                    : []),
                  { label: tr("Email delivery"), value: c.emailSentAt ? tr("Sent {0}", tr.message(timeAgo(c.emailSentAt))) : tr("Not sent") },
                  ...Object.entries(c.metadata).map(([k, v]) => ({ label: k, value: v })),
                ]}
              />
              <div className="mt-5 border-t border-slate-100 pt-4">
                <p className="text-xs font-medium tracking-wide text-slate-500 uppercase">{tr("Description")}</p>
                <p className="mt-1 text-sm text-slate-700">{c.description}</p>
              </div>
            </div>
          </div>

          <div className="card overflow-hidden" id="history">
            <div className="card-header">
              <h2 className="card-title">{tr("Verification history")}</h2>
              <Badge tone="violet">{tr("{0} total", c.verificationCount)}</Badge>
            </div>
            <table className="table">
              <thead><tr><th>{tr("When")}</th><th>{tr("Method")}</th><th>{tr("Result")}</th><th>{tr("Device")}</th><th>{tr("Location")}</th></tr></thead>
              <tbody>
                {logs.map((l) => (
                  <tr key={l.id}>
                    <td className="text-xs whitespace-nowrap">{formatDateTime(l.verifiedAt)}</td>
                    <td className="capitalize">{l.method === "qr" ? tr("QR scan") : tr(l.method)}</td>
                    <td><Badge tone={RESULT_TONE[l.result]}>{l.result.replace("_", " ")}</Badge></td>
                    <td className="capitalize">{tr(l.device)}</td>
                    <td>{l.country} <span className="mono text-xs text-slate-400">{l.ipAddress}</span></td>
                  </tr>
                ))}
                {!logs.length && <tr><td colSpan={5} className="py-8 text-center text-slate-500">{tr("This certificate has not been verified yet.")}</td></tr>}
              </tbody>
            </table>
          </div>
        </div>

        <div className="space-y-6">
          {isIssued(c) && (<div className="card">
              <div className="card-header">
                <h2 className="card-title">{tr("Share & verify")}</h2>
                <a href={`${c.verificationUrl}?s=link`} target="_blank" className="inline-flex items-center gap-1 text-sm font-medium text-brand-600" rel="noreferrer">
                  {tr("Public page")}{" "}<ExternalLink className="h-3.5 w-3.5" />
                </a>
              </div>
              <div className="card-body">
                <SharePanel url={c.verificationUrl} viewUrl={`${appUrl()}/c/${c.certificateNumber}`} title={c.title} organization={org.name} certificateNumber={c.certificateNumber} issuedAt={c.issuedAt} expiresAt={c.expiresAt} status={st} qrDataUrl={qr} />
              </div>
            </div>)}

          <div className="card">
            <div className="card-header">
              <h2 className="card-title flex items-center gap-2"><Fingerprint className="h-4 w-4 text-brand-600" />{" "}{tr("Digital fingerprint")}</h2>
              {integrity && (integrity.intact ? <Badge tone="green"><ShieldCheck className="h-3 w-3" />{" "}{tr("Intact")}</Badge> : <Badge tone="red">{tr("Tampered")}</Badge>)}
            </div>
            <div className="card-body space-y-3 text-sm">
              {c.certificateHash ? (<>
                  <div>
                    <p className="text-xs font-medium text-slate-500 uppercase">{tr("SHA-256 fingerprint")}</p>
                    <p className="mono mt-1 rounded-md bg-slate-50 p-2 text-xs break-all text-slate-700">{formatFingerprint(c.certificateHash)}</p>
                  </div>
                  <div>
                    <p className="text-xs font-medium text-slate-500 uppercase">{tr("Platform signature (HMAC-SHA256)")}</p>
                    <p className="mono mt-1 truncate text-xs text-slate-500">{c.signature}</p>
                  </div>
                  <ul className="space-y-1 text-xs text-slate-600">
                    <li className="flex items-center gap-2"><CircleCheck className={`h-3.5 w-3.5 ${integrity?.fingerprintMatches ? "text-emerald-600" : "text-red-500"}`} />{" "}{tr("Stored data matches fingerprint")}</li>
                    <li className="flex items-center gap-2"><CircleCheck className={`h-3.5 w-3.5 ${integrity?.signatureValid ? "text-emerald-600" : "text-red-500"}`} />{" "}{tr("Signature verified by platform key")}</li>
                  </ul>
                </>) : (<p className="text-slate-500">{tr("The fingerprint is generated when the certificate is issued.")}</p>)}
            </div>
          </div>

          <div className="card">
            <div className="card-header"><h2 className="card-title flex items-center gap-2"><History className="h-4 w-4 text-slate-400" />{" "}{tr("Audit timeline")}</h2><Link href={`/app/audit?entity=${c.id}`} className="link text-xs">{tr("Full history →")}</Link></div>
            <ol className="card-body space-y-4">
              {timeline.map((a) => (
                <li key={a.id} className="relative flex gap-3 pl-1">
                  <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-brand-500 ring-4 ring-brand-50" />
                  <div className="min-w-0 text-sm">
                    <Link href={`/app/audit?entity=${c.id}&event=${a.id}`} className="font-medium text-slate-900 hover:text-brand-700 hover:underline">{tr(AUDIT_ACTION_LABELS[a.action]) ?? a.action}</Link>
                    <p className="text-xs text-slate-500">{a.userName ?? tr("System")} · {formatDateTime(a.createdAt)}</p>
                    {a.action === "certificate.replaced" && replacement && (<p className="mt-1 flex items-center gap-1 text-xs text-slate-600">→ <ArrowRight className="h-3 w-3" /> {replacement.certificateNumber}</p>)}
                  </div>
                </li>
              ))}
            </ol>
          </div>
        </div>
      </div>
    </div>
  );
}
