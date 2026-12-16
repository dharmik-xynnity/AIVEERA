"use client";

import { useTr } from "#tr";
import { useActionState } from "react";
import { FormMessage, SubmitButton, type ActionState } from "@/components/ui/client";
import { submitFraudReportAction } from "./actions";

export function ReportForm({ certificateId }: { certificateId: string }) {
  const tr = useTr();
  const [state, action] = useActionState<ActionState, FormData>(submitFraudReportAction, null);
  if (state?.ok) return <FormMessage state={state} />;
  return (
    <form action={action} className="card card-body space-y-4">
      <div><label className="label">{tr("Certificate ID *")}</label><input name="certificateNumber" className="input mono uppercase" defaultValue={certificateId} required placeholder={tr("CERT-2026-XXXXXXXX")} /></div>
      <div>
        <label className="label">{tr("Reason *")}</label>
        <select name="reason" className="input" required>
          <option>{tr("Certificate ID not found")}</option>
          <option>{tr("Details don't match the verification page")}</option>
          <option>{tr("Suspected forged or altered document")}</option>
          <option>{tr("Suspected diploma mill / fraudulent issuer")}</option>
          <option>{tr("Other")}</option>
        </select>
      </div>
      <div><label className="label">{tr("Details *")}</label><textarea name="details" rows={4} className="input" required minLength={10} placeholder={tr("Describe what you observed…")} /></div>
      <div className="grid gap-4 sm:grid-cols-2">
        <div><label className="label">{tr("Your name (optional)")}</label><input name="reporterName" className="input" placeholder={tr("e.g. Alex Morgan, HR Manager")} /></div>
        <div><label className="label">{tr("Your email (optional)")}</label><input name="reporterEmail" type="email" className="input" placeholder="you@company.com" /></div>
      </div>
      <input name="website" className="hidden" tabIndex={-1} autoComplete="off" aria-hidden />
      <FormMessage state={state} />
      <SubmitButton className="btn-danger">{tr("Submit report")}</SubmitButton>
    </form>
  );
}
