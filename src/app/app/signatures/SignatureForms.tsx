"use client";

import { useTr } from "#tr";
import { useActionState, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { BellRing, PenLine, Replace, Send, Undo2 } from "lucide-react";
import { FormMessage, Modal, SubmitButton, type ActionState } from "@/components/ui/client";
import { SignaturePad } from "@/components/certificate/SignaturePad";
import { confirmDialog } from "@/components/ui/dialogs";
import { cancelSigningAction, issueSignedAction, remindSignatoryAction, replaceSignatoryAction } from "./actions";

/**
 * Review-and-sign form (AV-77): captures one signature and applies it to the listed certificates.
 * `action` is the server action that signs (in the app or through an emailed link).
 */
export function SignForm({ action, certIds, signatoryId, token, saved, count }: {
  action: (prev: ActionState, form: FormData) => Promise<ActionState>;
  certIds: string[];
  signatoryId?: string;
  token?: string;
  saved: string | null;
  count: number;
}) {
  const tr = useTr();
  const router = useRouter();
  const [value, setValue] = useState<string | null>(null);
  const [agreed, setAgreed] = useState(false);
  const [state, submit] = useActionState<ActionState, FormData>(async (prev, form) => {
    const result = await action(prev, form);
    if (result?.ok) router.refresh();
    return result;
  }, null);
  if (state?.ok) return <FormMessage state={state} />;
  return (
    <form action={submit} className="space-y-3">
      {certIds.map((id) => <input key={id} type="hidden" name="certId" value={id} />)}
      {signatoryId && <input type="hidden" name="signatoryId" value={signatoryId} />}
      {token && <input type="hidden" name="token" value={token} />}
      <SignaturePad saved={saved} onChange={setValue} />
      <label className="flex items-center gap-2 text-sm text-slate-700">
        <input type="checkbox" name="save" defaultChecked={!saved} />{tr("Save this as my signature for next time")}
      </label>
      <label className="flex items-start gap-2 text-sm text-slate-700">
        <input type="checkbox" className="mt-0.5" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} />
        <span>{tr("I have reviewed the certificate(s) above and sign them with this signature.")}</span>
      </label>
      <FormMessage state={state} />
      <SubmitButton disabled={!value || !agreed} pendingText={tr("Signing…")}>
        <PenLine className="h-4 w-4" />{" "}{count > 1 ? tr("Sign {0} certificates", count) : tr("Sign certificate")}
      </SubmitButton>
    </form>
  );
}

/** Remind / replace buttons for a signatory whose signature is missing (Signatures page and certificate page). */
export function SignatoryActions({ signatory, certIds, others, remind = true }: {
  signatory: { id: string; name: string };
  /** limit replacing to these certificates; empty = everything waiting for the signatory */
  certIds: string[];
  others: { id: string; name: string; designation: string }[];
  remind?: boolean;
}) {
  const tr = useTr();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [message, setMessage] = useState<ActionState>(null);
  const [pending, start] = useTransition();
  const [state, submit] = useActionState<ActionState, FormData>(async (prev, form) => {
    const result = await replaceSignatoryAction(prev, form);
    if (result?.ok) {
      setOpen(false);
      setMessage(result);
      router.refresh();
    }
    return result;
  }, null);
  return (
    <div className="flex flex-col items-end gap-1.5">
      <div className="flex flex-wrap justify-end gap-2">
        {remind && (
          <button type="button" className="btn-secondary btn-sm" disabled={pending}
            onClick={() => start(async () => { setMessage(await remindSignatoryAction(signatory.id)); router.refresh(); })}>
            <BellRing className="h-4 w-4" />{" "}{tr("Remind")}
          </button>
        )}
        <button type="button" className="btn-secondary btn-sm" onClick={() => setOpen(true)} disabled={!others.length}
          title={others.length ? undefined : tr("Add another active signatory first.")}>
          <Replace className="h-4 w-4" />{" "}{tr("Replace")}
        </button>
      </div>
      {message && <FormMessage state={message} />}
      <Modal open={open} onClose={() => setOpen(false)} title={tr("Replace {0}?", signatory.name)}
        description={certIds.length ? tr("On this certificate") : tr("On every certificate that waits for {0}", signatory.name)}>
        <form action={submit} className="space-y-4 text-sm text-slate-600">
          <input type="hidden" name="from" value={signatory.id} />
          {certIds.map((id) => <input key={id} type="hidden" name="certId" value={id} />)}
          <p>{tr("The new signatory is asked to sign instead. Signatures already given by others stay.")}</p>
          <div>
            <label className="label" htmlFor={`to-${signatory.id}`}>{tr("New signatory")}</label>
            <select id={`to-${signatory.id}`} name="to" className="input" required>
              {others.map((o) => <option key={o.id} value={o.id}>{o.name}{o.designation ? ` · ${o.designation}` : ""}</option>)}
            </select>
          </div>
          <FormMessage state={state} />
          <div className="flex justify-end gap-2">
            <button type="button" className="btn-secondary" onClick={() => setOpen(false)}>{tr("Cancel")}</button>
            <SubmitButton pendingText={tr("Replacing…")}><Replace className="h-4 w-4" /> {tr("Replace")}</SubmitButton>
          </div>
        </form>
      </Modal>
    </div>
  );
}

/** Issues certificates that every signatory signed but the plan's limit held back. */
export function IssueSignedButton({ certIds }: { certIds: string[] }) {
  const tr = useTr();
  const router = useRouter();
  const [pending, start] = useTransition();
  const [message, setMessage] = useState<ActionState>(null);
  return (
    <div className="flex flex-col items-end gap-1.5">
      <button type="button" className="btn-primary btn-sm" disabled={pending}
        onClick={() => start(async () => { setMessage(await issueSignedAction(certIds)); router.refresh(); })}>
        <Send className="h-4 w-4" />{" "}{tr("Issue now")}
      </button>
      {message && <FormMessage state={message} />}
    </div>
  );
}

/** Takes a certificate out of signing, back to draft (signatures already given are discarded). */
export function CancelSigningButton({ certId }: { certId: string }) {
  const tr = useTr();
  const router = useRouter();
  const [pending, start] = useTransition();
  const [message, setMessage] = useState<ActionState>(null);
  const cancel = async () => {
    const ok = await confirmDialog({
      title: tr("Back to draft?"), message: tr("Signatures already given are discarded. Issuing it again asks every signatory again."),
      confirmLabel: tr("Back to draft"), danger: true,
    });
    if (ok) start(async () => { setMessage(await cancelSigningAction(certId)); router.refresh(); });
  };
  return (
    <div className="flex flex-col items-end gap-1.5">
      <button type="button" className="btn-secondary btn-sm" disabled={pending} onClick={cancel}><Undo2 className="h-4 w-4" />{" "}{tr("Back to draft")}</button>
      {message && <FormMessage state={message} />}
    </div>
  );
}
