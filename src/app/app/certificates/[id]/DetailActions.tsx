"use client";

import { useTr } from "#tr";
import Link from "next/link";
import { confirmDialog } from "@/components/ui/dialogs";
import { useState, useTransition } from "react";
import { Ban, Download, Pencil, Replace, Send, Stamp, Trash2 } from "lucide-react";
import { Modal } from "@/components/ui/client";
import { deleteDraftAction, issueDraftAction, resendAction } from "../actions";
import { RevokeDialog } from "../RowActions";

export function DetailActions({ cert, perms, emailEnabled, issueBlocked, approvalNeeded = false, signers = [] }: {
  cert: { id: string; certificateNumber: string; recipientName: string; status: string; hasEmail: boolean };
  perms: { issue: boolean; edit: boolean; revoke: boolean; download: boolean };
  emailEnabled: boolean;
  issueBlocked: string | null;
  /** issuing this draft asks for approval first (AV-75) */
  approvalNeeded?: boolean;
  /** signatories of the template's signature slots (AV-77): they are asked to sign before it is issued */
  signers?: string[];
}) {
  const tr = useTr();
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [revoke, setRevoke] = useState(false);
  const [confirmIssue, setConfirmIssue] = useState(false);
  const [sendEmail, setSendEmail] = useState(emailEnabled && cert.hasEmail);
  const draft = cert.status === "draft";
  const issued = !draft && cert.status !== "pending_approval" && cert.status !== "pending_signatures";
  const run = (fn: () => Promise<{ ok?: boolean; error?: string; message?: string } | null | undefined>) =>
    start(async () => {
      const r = await fn();
      if (r) setMsg({ ok: !r.error, text: r.error ?? r.message ?? "Done" });
    });

  return (
    <div className="flex flex-col items-end gap-2">
      <div className="flex flex-wrap justify-end gap-2">
        {draft && perms.edit && (
          <>
            <button className="btn-ghost text-red-600 hover:bg-red-50" disabled={pending} onClick={async () => { if (await confirmDialog({ title: tr("Delete this draft?"), message: tr("Its ID will be retired permanently."), confirmLabel: tr("Delete draft"), danger: true })) run(() => deleteDraftAction(cert.id)); }}>
              <Trash2 className="h-4 w-4" />{" "}{tr("Delete draft")}
            </button>
            <Link href={`/app/certificates/${cert.id}/edit`} className="btn-secondary"><Pencil className="h-4 w-4" />{" "}{tr("Edit")}</Link>
          </>
        )}
        {draft && perms.issue && (
          <button className="btn-primary" disabled={pending || Boolean(issueBlocked)} title={issueBlocked ?? undefined} onClick={() => setConfirmIssue(true)}>
            <Stamp className="h-4 w-4" />{" "}{approvalNeeded ? tr("Submit for approval") : tr("Issue certificate")}
          </button>
        )}
        {issued && perms.download && (
          <a href={`/api/certificates/${cert.certificateNumber}/pdf?download=1`} className="btn-secondary"><Download className="h-4 w-4" />{" "}{tr("Download PDF")}</a>
        )}
        {issued && cert.hasEmail && emailEnabled && (
          <button className="btn-secondary" disabled={pending} onClick={() => run(() => resendAction(cert.id))}><Send className="h-4 w-4" />{" "}{tr("Resend")}</button>
        )}
        {issued && perms.revoke && cert.status !== "replaced" && (
          <Link href={`/app/certificates/new?replace=${cert.id}`} className="btn-secondary"><Replace className="h-4 w-4" />{" "}{tr("Replace")}</Link>
        )}
        {["valid", "expired", "suspended"].includes(cert.status) && perms.revoke && (
          <button className="btn-danger" onClick={() => setRevoke(true)}><Ban className="h-4 w-4" />{" "}{tr("Revoke")}</button>
        )}
      </div>
      {msg && <p className={`text-sm ${msg.ok ? "text-emerald-700" : "text-red-600"}`}>{tr.message(msg.text)}</p>}
      {issueBlocked && draft && <p className="max-w-md text-right text-xs text-amber-700">{issueBlocked}</p>}
      <RevokeDialog open={revoke} onClose={() => setRevoke(false)} certId={cert.id} certificateNumber={cert.certificateNumber} recipientName={cert.recipientName} />
      <Modal open={confirmIssue} onClose={() => setConfirmIssue(false)} title={approvalNeeded ? tr("Submit for approval?") : tr("Issue this certificate?")} description={cert.certificateNumber}>
        <div className="space-y-4 text-sm text-slate-600">
          {approvalNeeded && <p className="rounded-lg bg-brand-50 p-3 text-brand-950">{tr("Your organization requires approval. The certificate is issued and emailed only after someone else approves it.")}</p>}
          {signers.length > 0 && <p className="rounded-lg bg-brand-50 p-3 text-brand-950">{tr("{0} will be asked to sign. The certificate is issued and emailed once all of them have signed.", signers.join(", "))}</p>}
          <p>{tr("Issuing seals the certificate with a SHA-256 fingerprint and platform signature. Afterwards its core information becomes immutable — changes require a replacement certificate.")}</p>
          <label className="flex items-center gap-2 text-slate-700">
            <input type="checkbox" checked={sendEmail} disabled={!emailEnabled || !cert.hasEmail} onChange={(e) => setSendEmail(e.target.checked)} className="rounded border-slate-300" />
            {tr("Email the certificate to {0}", cert.recipientName)}
          </label>
          <div className="flex justify-end gap-2">
            <button className="btn-secondary" onClick={() => setConfirmIssue(false)}>{tr("Cancel")}</button>
            <button className="btn-primary" disabled={pending} onClick={() => { setConfirmIssue(false); run(() => issueDraftAction(cert.id, sendEmail)); }}>
              <Stamp className="h-4 w-4" />{" "}{approvalNeeded ? tr("Submit for approval") : tr("Issue now")}
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
