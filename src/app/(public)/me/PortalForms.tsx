"use client";

import { LinkedInIcon } from "@/components/certificate/SharePanel";
import { useTr } from "#tr";
import Link from "next/link";
import { useActionState, useState, useTransition } from "react";
import { Download, Eye, EyeOff, Star, Trash2 } from "lucide-react";
import { CopyButton, FormMessage, SubmitButton, type ActionState } from "@/components/ui/client";
import { confirmDialog } from "@/components/ui/dialogs";
import {
  addRecipientEmailAction, confirmRecipientClaimAction, confirmRecipientSignInAction, deleteRecipientAccountAction, removeRecipientEmailAction,
  requestRecipientLinkAction, setCertificateVisibilityAction, setPrimaryRecipientEmailAction, updateRecipientProfileAction,
} from "./actions";

export function RecipientSignInForm({ devMailbox }: { devMailbox: boolean }) {
  const tr = useTr();
  const [state, action] = useActionState<ActionState, FormData>(requestRecipientLinkAction, null);
  const sentTo = state?.ok ? String(state.data?.email ?? "") : "";
  return (
    <form action={action} className="space-y-4">
      <div>
        <label className="label" htmlFor="recipient-email">{tr("Email address")}</label>
        <input id="recipient-email" className="input" type="email" name="email" required autoComplete="email" placeholder="you@example.com" />
        {state?.fieldErrors?.email && <p className="mt-1 text-xs text-red-600">{tr.message(state.fieldErrors.email)}</p>}
      </div>
      <FormMessage state={state} />
      {sentTo && devMailbox && (
        <Link href={`/mailbox?to=${encodeURIComponent(sentTo)}`} className="btn-secondary btn-sm">{tr("Open dev mailbox")}</Link>
      )}
      <SubmitButton className="btn-primary w-full py-2.5" pendingText={tr("Sending…")}>{tr("Email me a sign-in link")}</SubmitButton>
    </form>
  );
}

export function ConfirmLinkForm({ token, kind, mergeFrom }: { token: string; kind: "sign_in" | "claim"; mergeFrom?: string }) {
  const tr = useTr();
  const [state, action] = useActionState<ActionState, FormData>(kind === "sign_in" ? confirmRecipientSignInAction : confirmRecipientClaimAction, null);
  return (
    <form action={action} className="space-y-4">
      <input type="hidden" name="token" value={token} />
      {mergeFrom && (
        <label className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
          <input type="checkbox" name="mergeConsent" required className="mt-0.5" />
          <span>{tr("{0} already has its own account. I agree to merge it into this one: its addresses and certificates move here and it is closed.", mergeFrom)}</span>
        </label>
      )}
      <FormMessage state={state} />
      <SubmitButton className="btn-primary w-full py-2.5" pendingText={tr("Please wait…")}>
        {kind === "sign_in" ? tr("Sign in") : tr("Confirm email")}
      </SubmitButton>
    </form>
  );
}

export function ProfileForm({ displayName, handle, profilePublic, profileBase }: { displayName: string; handle: string | null; profilePublic: boolean; profileBase: string }) {
  const tr = useTr();
  const [state, action] = useActionState<ActionState, FormData>(updateRecipientProfileAction, null);
  return (
    <form action={action} className="space-y-4">
      <div>
        <label className="label" htmlFor="displayName">{tr("Name on your profile")}</label>
        <input id="displayName" className="input" name="displayName" defaultValue={displayName} maxLength={80} placeholder={tr("Your full name")} />
        {state?.fieldErrors?.displayName && <p className="mt-1 text-xs text-red-600">{tr.message(state.fieldErrors.displayName)}</p>}
      </div>
      <div>
        <label className="label" htmlFor="handle">{tr("Public profile address")}</label>
        <div className="flex items-center rounded-lg border border-slate-300 bg-white focus-within:ring-2 focus-within:ring-brand-500">
          <span className="truncate pl-3 text-sm text-slate-500">{profileBase}</span>
          <input id="handle" className="min-w-0 flex-1 rounded-r-lg border-0 bg-transparent py-2 pr-3 pl-0.5 text-sm outline-none" name="handle" defaultValue={handle ?? ""} maxLength={32} placeholder="your-name" />
        </div>
        {state?.fieldErrors?.handle && <p className="mt-1 text-xs text-red-600">{tr.message(state.fieldErrors.handle)}</p>}
      </div>
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" name="profilePublic" defaultChecked={profilePublic} className="mt-0.5" />
        <span>
          {tr("Make my profile public")}
          <span className="block text-xs text-slate-500">{tr("Anyone with the address can see your valid and expired certificates, except the ones you hide.")}</span>
        </span>
      </label>
      <FormMessage state={state} />
      <SubmitButton pendingText={tr("Saving…")}>{tr("Save profile")}</SubmitButton>
    </form>
  );
}

export function AddEmailForm() {
  const tr = useTr();
  const [state, action] = useActionState<ActionState, FormData>(addRecipientEmailAction, null);
  return (
    <form action={action} className="space-y-3">
      <div className="flex flex-col gap-2 sm:flex-row">
        <input className="input flex-1" type="email" name="email" required placeholder="other@example.com" aria-label={tr("Another email address")} />
        <SubmitButton className="btn-secondary" pendingText={tr("Sending…")}>{tr("Add email")}</SubmitButton>
      </div>
      <FormMessage state={state} />
    </form>
  );
}

export function EmailRowActions({ emailId, email, primary }: { emailId: string; email: string; primary: boolean }) {
  const tr = useTr();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  if (primary) return null;
  const run = (fn: () => Promise<ActionState>) => start(async () => {
    const result = await fn();
    setError(result?.error ?? null);
  });
  return (
    <div className="flex flex-wrap items-center gap-1">
      <button type="button" className="btn-ghost btn-sm" disabled={pending} onClick={() => run(() => setPrimaryRecipientEmailAction(emailId))}>
        <Star className="h-3.5 w-3.5" />{" "}{tr("Make primary")}
      </button>
      <button
        type="button" className="btn-ghost btn-sm text-red-600" disabled={pending}
        onClick={async () => {
          if (await confirmDialog({ title: tr("Remove {0}?", email), message: tr("Certificates issued to this address will no longer appear in your account."), confirmLabel: tr("Remove"), danger: true })) {
            run(() => removeRecipientEmailAction(emailId));
          }
        }}
      >
        <Trash2 className="h-3.5 w-3.5" />{" "}{tr("Remove")}
      </button>
      {error && <p className="w-full text-xs text-red-600">{tr.message(error)}</p>}
    </div>
  );
}

/** Per-certificate actions in the portal: PDF, copy link, LinkedIn and show/hide on the public profile. */
export function CertificateActions({ certificateId, certificateNumber, viewUrl, linkedInUrl, hidden, publicEligible }: {
  certificateId: string;
  certificateNumber: string;
  viewUrl: string;
  /** null when the certificate can't be shared (revoked, suspended or replaced) */
  linkedInUrl: string | null;
  hidden: boolean;
  publicEligible: boolean;
}) {
  const tr = useTr();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-2">
        <a href={`/api/certificates/${certificateNumber}/pdf?download=1`} className="btn-primary btn-sm"><Download className="h-3.5 w-3.5" />{" "}{tr("Download PDF")}</a>
        <CopyButton value={viewUrl} label={tr("Copy link")} />
        {linkedInUrl && <a href={linkedInUrl} target="_blank" rel="noreferrer" className="btn-sm btn bg-[#0a66c2] text-white hover:bg-[#004182]"><LinkedInIcon className="h-3.5 w-3.5" />{" "}{tr("Add to LinkedIn")}</a>}
        {publicEligible && (
          <button
            type="button" className="btn-ghost btn-sm" disabled={pending}
            onClick={() => start(async () => setError((await setCertificateVisibilityAction(certificateId, !hidden))?.error ?? null))}
            title={hidden ? tr("Show this certificate on your public profile") : tr("Hide this certificate from your public profile")}
          >
            {hidden ? <><Eye className="h-3.5 w-3.5" />{" "}{tr("Show on profile")}</> : <><EyeOff className="h-3.5 w-3.5" />{" "}{tr("Hide from profile")}</>}
          </button>
        )}
      </div>
      {error && <p className="text-xs text-red-600">{tr.message(error)}</p>}
    </div>
  );
}

export function DeleteAccountForm() {
  const tr = useTr();
  const [state, action] = useActionState<ActionState, FormData>(deleteRecipientAccountAction, null);
  return (
    <form action={action} className="space-y-3">
      <label className="label" htmlFor="confirm-delete">{tr("Type your primary email to confirm")}</label>
      <input id="confirm-delete" className="input" name="confirm" type="email" required autoComplete="off" />
      <FormMessage state={state} />
      <SubmitButton className="btn-danger" pendingText={tr("Deleting…")}>{tr("Delete my account")}</SubmitButton>
    </form>
  );
}
