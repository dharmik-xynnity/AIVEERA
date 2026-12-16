"use client";

import { useTr } from "#tr";
import { useActionState, useState, useTransition } from "react";
import { FileSignature, Trash2 } from "lucide-react";
import { confirmDialog } from "@/components/ui/dialogs";
import { FormMessage, SubmitButton, type ActionState } from "@/components/ui/client";
import { removePlatformPdfCertificateAction, uploadPlatformPdfCertificateAction } from "../actions";

export interface PlatformCertificateView {
  source: "uploaded" | "generated";
  subject: string;
  issuer: string;
  fingerprint: string;
  notBefore: string;
  notAfter: string;
}

/**
 * Admin → Platform & security: the certificate that signs the PDFs of every organization without its own (AV-70).
 * Without an uploaded one, a generated self-signed certificate signs.
 */
export function PlatformPdfCertificateCard({ current }: { current: PlatformCertificateView | null }) {
  const tr = useTr();
  const [state, upload] = useActionState<ActionState, FormData>(uploadPlatformPdfCertificateAction, null);
  const [removeState, setRemoveState] = useState<ActionState>(null);
  const [pending, start] = useTransition();
  const uploaded = current?.source === "uploaded";
  const daysLeft = current ? Math.ceil((new Date(current.notAfter).getTime() - Date.now()) / 864e5) : 0;
  const remove = async () => {
    if (!(await confirmDialog({
      title: tr("Remove the platform certificate?"),
      message: tr("New PDFs of organizations without their own certificate will be signed with a generated certificate, which readers do not trust. PDFs already downloaded keep their signature."),
      confirmLabel: tr("Remove certificate"),
      danger: true,
    }))) return;
    start(async () => setRemoveState(await removePlatformPdfCertificateAction()));
  };
  return (
    <div className="card card-body mt-6 space-y-4">
      <div>
        <h2 className="card-title flex items-center gap-2"><FileSignature className="h-4 w-4" />{" "}{tr("Platform PDF signing certificate")}</h2>
        <p className="mt-1 max-w-3xl text-xs text-slate-500">{tr("Signs the certificate PDFs of every organization that has not uploaded its own certificate. Use a document-signing certificate from a certificate authority on the Adobe Approved Trust List so readers show the signature as trusted.")}</p>
      </div>

      {current ? (
        <div className="space-y-1 rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs text-slate-600">
          <p className="text-sm font-medium text-slate-800">
            {current.subject}{" "}
            <span className={uploaded ? "text-emerald-700" : "text-amber-700"}>({uploaded ? tr("uploaded") : tr("generated, not trusted by readers")})</span>
          </p>
          <div><span className="font-medium">{tr("Issued by")}:</span> {current.issuer}</div>
          <div><span className="font-medium">{tr("Validity")}:</span> {current.notBefore.slice(0, 10)} – {current.notAfter.slice(0, 10)}</div>
          <div className="mono break-all"><span className="font-sans font-medium">{tr("SHA-256 fingerprint")}:</span> {current.fingerprint}</div>
          {uploaded && daysLeft <= 30 && (
            <p className="text-sm text-amber-700">{daysLeft > 0
              ? tr("This certificate expires in {0} days. Upload a renewed one to keep signing with it.", String(daysLeft))
              : tr("This certificate has expired. A generated certificate signs until you upload a new one.")}</p>
          )}
        </div>
      ) : (
        <p className="text-sm text-slate-500">{tr("No certificate yet. A self-signed one is generated when the first PDF is signed.")}</p>
      )}

      <form action={upload} className="space-y-3">
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label className="label text-xs">{uploaded ? tr("Replace with a new certificate (.p12 / .pfx)") : tr("Upload a certificate (.p12 / .pfx)")}</label>
            <input name="file" type="file" accept=".p12,.pfx,application/x-pkcs12" className="input" required />
          </div>
          <div>
            <label className="label text-xs">{tr("Certificate password")}</label>
            <input name="password" type="password" className="input" autoComplete="off" />
          </div>
        </div>
        <p className="hint">{tr("The password is only used to open the file and is not kept; the private key is stored encrypted.")}</p>
        <div className="flex flex-wrap items-center gap-3">
          <SubmitButton>{uploaded ? tr("Replace certificate") : tr("Upload certificate")}</SubmitButton>
          {uploaded && (
            <button type="button" className="btn-secondary" disabled={pending} onClick={remove}>
              <Trash2 className="h-4 w-4" />{" "}{tr("Remove certificate")}
            </button>
          )}
        </div>
      </form>
      <FormMessage state={state} />
      <FormMessage state={removeState} />
    </div>
  );
}
