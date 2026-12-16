"use client";

import { useTr } from "#tr";
import Link from "next/link";
import { useActionState, useState, useTransition } from "react";
import { FileSignature, Trash2 } from "lucide-react";
import { confirmDialog } from "@/components/ui/dialogs";
import { FormMessage, SubmitButton, type ActionState } from "@/components/ui/client";
import { removePdfCertificateAction, uploadPdfCertificateAction } from "../actions";

export interface PdfCertificateView {
  subject: string;
  issuer: string;
  serialNumber: string;
  fingerprint: string;
  notBefore: string;
  notAfter: string;
  createdAt: string;
}

/** Settings → Branding: the certificate that signs this organization's PDFs (AV-70). */
export function PdfSigningCard({ enabled, own, usingOwn, platformSigner }: {
  enabled: boolean;
  own: PdfCertificateView | null;
  /** false when the own certificate exists but does not sign (expired, or the plan no longer includes it) */
  usingOwn: boolean;
  platformSigner: string;
}) {
  const tr = useTr();
  const [state, upload] = useActionState<ActionState, FormData>(uploadPdfCertificateAction, null);
  const [removeState, setRemoveState] = useState<ActionState>(null);
  const [pending, start] = useTransition();
  const expired = own ? new Date(own.notAfter).getTime() < Date.now() : false;
  const daysLeft = own ? Math.ceil((new Date(own.notAfter).getTime() - Date.now()) / 864e5) : 0;
  const remove = async () => {
    if (!(await confirmDialog({
      title: tr("Remove the signing certificate?"),
      message: tr("New PDFs will be signed with the platform certificate. PDFs already downloaded keep their signature."),
      confirmLabel: tr("Remove certificate"),
    }))) return;
    start(async () => setRemoveState(await removePdfCertificateAction()));
  };
  return (
    <div className="card card-body mt-6 space-y-4">
      <div>
        <h2 className="card-title flex items-center gap-2"><FileSignature className="h-4 w-4" />{" "}{tr("PDF signing certificate")}</h2>
        <p className="mt-1 max-w-2xl text-sm text-slate-500">{tr("Certificate PDFs are digitally signed, so Adobe Reader and other PDF readers show that they are genuine and unchanged. Editing a signed PDF breaks its signature.")}</p>
      </div>

      <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm">
        <span className="label">{tr("Signed by")}</span>
        {own && usingOwn ? (
          <p className="font-medium text-slate-800">{own.subject}</p>
        ) : (
          <p className="text-slate-700">{tr("The platform certificate ({0})", platformSigner)}</p>
        )}
      </div>

      {own && (
        <div className="space-y-1 text-xs text-slate-600">
          <div><span className="font-medium">{tr("Certificate holder")}:</span> {own.subject}</div>
          <div><span className="font-medium">{tr("Issued by")}:</span> {own.issuer}</div>
          <div><span className="font-medium">{tr("Validity")}:</span> {own.notBefore.slice(0, 10)} – {own.notAfter.slice(0, 10)}</div>
          <div className="mono break-all"><span className="font-sans font-medium">{tr("SHA-256 fingerprint")}:</span> {own.fingerprint}</div>
          {expired ? (
            <p className="text-sm text-red-700">{tr("This certificate has expired. PDFs are signed with the platform certificate until you upload a new one.")}</p>
          ) : daysLeft <= 30 ? (
            <p className="text-sm text-amber-700">{tr("This certificate expires in {0} days. Upload a renewed one to keep signing with it.", String(daysLeft))}</p>
          ) : null}
          {!usingOwn && !expired && !enabled && <p className="text-sm text-amber-700">{tr("Your plan no longer includes your own signing certificate, so the platform certificate signs.")}</p>}
        </div>
      )}

      {!enabled ? (
        <p className="text-sm text-amber-700">{tr("{0} to sign PDFs with your organization's own certificate (Business and Enterprise).", <Link href="/app/settings/billing" className="underline">{tr("Upgrade your plan")}</Link>)}</p>
      ) : (
        <form action={upload} className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="label">{own ? tr("Replace with a new certificate (.p12 / .pfx)") : tr("Your certificate (.p12 / .pfx)")}</label>
              <input name="file" type="file" accept=".p12,.pfx,application/x-pkcs12" className="input" required />
            </div>
            <div>
              <label className="label">{tr("Certificate password")}</label>
              <input name="password" type="password" className="input" autoComplete="off" />
            </div>
          </div>
          <p className="hint">{tr("Use a document-signing certificate from a certificate authority on the Adobe Approved Trust List so readers show the signature as trusted. The password is only used to open the file and is not kept; the private key is stored encrypted.")}</p>
          <div className="flex flex-wrap items-center gap-3">
            <SubmitButton>{own ? tr("Replace certificate") : tr("Upload certificate")}</SubmitButton>
            {own && (
              <button type="button" className="btn-secondary" disabled={pending} onClick={remove}>
                <Trash2 className="h-4 w-4" />{" "}{tr("Remove certificate")}
              </button>
            )}
          </div>
        </form>
      )}
      <FormMessage state={state} />
      <FormMessage state={removeState} />
    </div>
  );
}
