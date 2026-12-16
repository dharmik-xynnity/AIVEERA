"use client";

import Link from "next/link";
import { startTransition, useActionState, useState } from "react";
import { Eye, EyeOff } from "lucide-react";
import { FormMessage, SubmitButton, type ActionState } from "@/components/ui/client";
import { CountrySelect } from "@/components/CountrySelect";
import type { CountryOption } from "@/lib/services/countries";
import {
  acceptInviteAction, forgotPasswordAction, loginAction, mfaAction, registerAction, resendVerificationAction, resetPasswordAction,
} from "./actions";
import { useT } from "@/lib/i18n/client";
import { richText } from "@/lib/i18n";

function PasswordInput({ name = "password", placeholder, autoComplete }: { name?: string; placeholder?: string; autoComplete?: string }) {
  const [show, setShow] = useState(false);
  const t = useT();
  return (
    <div className="relative">
      <input className="input pr-10" type={show ? "text" : "password"} name={name} required placeholder={placeholder ?? t("auth.passwordPlaceholder")} autoComplete={autoComplete} />
      <button type="button" onClick={() => setShow(!show)} className="absolute inset-y-0 right-0 px-3 text-slate-400 hover:text-slate-700" aria-label={t("auth.showPassword")}>
        {show ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
      </button>
    </div>
  );
}

export function LoginForm({ next }: { next?: string }) {
  const [state, action] = useActionState<ActionState, FormData>(loginAction, null);
  const [resendState, resend] = useActionState<ActionState, FormData>(resendVerificationAction, null);
  const unverified = state?.data?.unverified as string | undefined;
  const t = useT();
  return (
    <div className="space-y-5">
      <form action={action} className="space-y-4">
        <input type="hidden" name="next" value={next ?? ""} />
        <div>
          <label className="label">{t("auth.workEmail")}</label>
          <input className="input" type="email" name="email" required autoComplete="email" placeholder="you@organization.com" />
        </div>
        <div>
          <div className="flex items-center justify-between">
            <label className="label">{t("auth.password")}</label>
            <Link href="/forgot-password" className="mb-1.5 text-xs font-medium text-brand-600 hover:text-brand-700">
              {t("auth.forgot")}
            </Link>
          </div>
          <PasswordInput autoComplete="current-password" />
        </div>
        <FormMessage state={state} />
        <SubmitButton className="btn-primary w-full py-2.5" pendingText={t("auth.signingIn")}>
          {t("auth.signIn")}
        </SubmitButton>
      </form>
      {unverified && (
        <form action={resend} className="text-center text-sm">
          <input type="hidden" name="email" value={unverified} />
          <FormMessage state={resendState} />
          <SubmitButton className="btn-ghost mt-2 text-brand-700">{t("auth.resendVerification")}</SubmitButton>
        </form>
      )}
    </div>
  );
}

export function MfaForm({ next }: { next?: string }) {
  const [state, action] = useActionState<ActionState, FormData>(mfaAction, null);
  const t = useT();
  return (
    <form action={action} className="space-y-4">
      <input type="hidden" name="next" value={next ?? ""} />
      <div>
        <label className="label">{t("auth.mfa.code")}</label>
        <input className="input text-center font-mono text-2xl tracking-[0.5em]" name="code" inputMode="numeric" autoComplete="one-time-code" maxLength={7} required autoFocus placeholder="••••••" />
      </div>
      <FormMessage state={state} />
      <SubmitButton className="btn-primary w-full py-2.5" pendingText={t("auth.mfa.pending")}>
        {t("auth.mfa.submit")}
      </SubmitButton>
    </form>
  );
}

/** The current Terms & Conditions version a form asks the user to accept (Admin → Legal documents), if one is published. */
export interface TermsRef {
  id: string;
  version: string;
}

/** "I agree to the Terms of Service and Privacy Policy", linking both pages (new tab), with the version accepted. */
function TermsCheckbox({ terms, checked, onChange }: { terms: TermsRef | null; checked?: boolean; onChange?: (e: React.ChangeEvent<HTMLInputElement>) => void }) {
  const t = useT();
  const link = (href: string, key: string, label: string) => (
    <a key={key} href={href} target="_blank" rel="noreferrer" className="font-medium text-brand-600 hover:text-brand-700">{label}</a>
  );
  return (
    <label className="flex items-start gap-2 text-sm text-slate-600">
      {terms && <input type="hidden" name="termsDocumentId" value={terms.id} />}
      <input type="checkbox" name="terms" required checked={checked} onChange={onChange} className="mt-0.5 rounded border-slate-300" />
      <span>
        {richText(t("auth.register.agree"), {
          terms: link("/terms", "t", t("auth.register.terms")),
          privacy: link("/privacy", "p", t("auth.register.privacy")),
        })}
        {terms && <span className="text-slate-400"> (v{terms.version})</span>}
      </span>
    </label>
  );
}

export function RegisterForm({ defaults, countries, terms = null }: { defaults?: { email?: string; name?: string }; countries: CountryOption[]; terms?: TermsRef | null }) {
  const [state, action, pending] = useActionState<ActionState, FormData>(registerAction, null);
  const t = useT();
  // controlled, so a validation error (React resets uncontrolled fields after submit) keeps what was typed;
  // the password is intentionally left uncontrolled and cleared
  const [v, setV] = useState({ name: defaults?.name ?? "", email: defaults?.email ?? "", organization: "", website: "", country: "", terms: false });
  const set = (k: keyof typeof v) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
    setV((p) => ({ ...p, [k]: e.target.type === "checkbox" ? (e.target as HTMLInputElement).checked : e.target.value }));
  const fe = state?.fieldErrors ?? {};
  const err = (k: string) => (fe[k] ? <p className="mt-1 text-xs text-red-600">{fe[k]}</p> : null);
  return (
    // submitted through a transition: after a plain form action React resets the form, which blanks the controlled
    // country select and terms checkbox
    <form
      action={action}
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        const form = e.currentTarget;
        const data = new FormData(form);
        const password = form.elements.namedItem("password");
        if (password instanceof HTMLInputElement) password.value = "";
        startTransition(() => action(data));
      }}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label className="label" htmlFor="register-name">{t("auth.register.name")}</label>
          <input id="register-name" className="input" name="name" required value={v.name} onChange={set("name")} autoComplete="name" placeholder={t("auth.register.namePlaceholder")} />
          {err("name")}
        </div>
        <div>
          <label className="label" htmlFor="register-email">{t("auth.workEmail")}</label>
          <input id="register-email" className="input" type="email" name="email" required value={v.email} onChange={set("email")} autoComplete="email" placeholder="jane@organization.com" />
          {err("email")}
        </div>
      </div>
      <div>
        <label className="label" htmlFor="register-org">{t("auth.register.organization")}</label>
        <input id="register-org" className="input" name="organization" required value={v.organization} onChange={set("organization")} placeholder={t("auth.register.organizationPlaceholder")} />
        {err("organization")}
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label className="label" htmlFor="register-website">{t("auth.register.website")} <span className="font-normal text-slate-400">{t("auth.optional")}</span></label>
          <input id="register-website" className="input" name="website" value={v.website} onChange={set("website")} placeholder="https://" />
        </div>
        <div>
          <label className="label" htmlFor="register-country">{t("auth.register.country")}</label>
          <CountrySelect id="register-country" countries={countries} value={v.country} onChange={set("country")} />
          {err("country")}
        </div>
      </div>
      <div>
        <label className="label">{t("auth.password")}</label>
        <PasswordInput autoComplete="new-password" placeholder={t("auth.register.passwordPlaceholder")} />
        {err("password") ?? <p className="hint">{t("auth.register.passwordHint")}</p>}
      </div>
      <TermsCheckbox terms={terms} checked={v.terms} onChange={set("terms")} />
      {err("terms")}
      <FormMessage state={state} />
      <SubmitButton className="btn-primary w-full py-2.5" disabled={pending}>
        {pending ? t("auth.register.pending") : t("auth.register.submit")}
      </SubmitButton>
    </form>
  );
}

export function ForgotForm() {
  const [state, action] = useActionState<ActionState, FormData>(forgotPasswordAction, null);
  const t = useT();
  return (
    <form action={action} className="space-y-4">
      <div>
        <label className="label">{t("auth.email")}</label>
        <input className="input" type="email" name="email" required autoComplete="email" placeholder="you@organization.com" />
      </div>
      <FormMessage state={state} />
      <SubmitButton className="btn-primary w-full py-2.5" pendingText={t("auth.forgot.pending")}>
        {t("auth.forgot.submit")}
      </SubmitButton>
    </form>
  );
}

export function ResetForm({ token }: { token: string }) {
  const [state, action] = useActionState<ActionState, FormData>(resetPasswordAction, null);
  const t = useT();
  return (
    <form action={action} className="space-y-4">
      <input type="hidden" name="token" value={token} />
      <div>
        <label className="label">{t("auth.reset.new")}</label>
        <PasswordInput autoComplete="new-password" placeholder={t("auth.reset.newPlaceholder")} />
      </div>
      <div>
        <label className="label">{t("auth.reset.confirm")}</label>
        <PasswordInput name="confirm" autoComplete="new-password" placeholder={t("auth.reset.confirmPlaceholder")} />
      </div>
      <FormMessage state={state} />
      <SubmitButton className="btn-primary w-full py-2.5" pendingText={t("auth.saving")}>
        {t("auth.reset.submit")}
      </SubmitButton>
    </form>
  );
}

export function InviteForm({ token, name, terms = null }: { token: string; name: string; terms?: TermsRef | null }) {
  const [state, action] = useActionState<ActionState, FormData>(acceptInviteAction, null);
  const t = useT();
  return (
    <form action={action} className="space-y-4">
      <input type="hidden" name="token" value={token} />
      <div>
        <label className="label">{t("auth.invite.name")}</label>
        <input className="input" name="name" defaultValue={name} required placeholder={t("auth.register.namePlaceholder")} autoComplete="name" />
      </div>
      <div>
        <label className="label">{t("auth.invite.password")}</label>
        <PasswordInput autoComplete="new-password" placeholder={t("auth.register.passwordPlaceholder")} />
      </div>
      {terms && <TermsCheckbox terms={terms} />}
      <FormMessage state={state} />
      <SubmitButton className="btn-primary w-full py-2.5" pendingText={t("auth.invite.pending")}>
        {t("auth.invite.submit")}
      </SubmitButton>
    </form>
  );
}

export function ResendForm({ email }: { email: string }) {
  const [state, action] = useActionState<ActionState, FormData>(resendVerificationAction, null);
  const t = useT();
  return (
    <form action={action} className="space-y-3">
      <input type="hidden" name="email" value={email} />
      <FormMessage state={state} />
      <SubmitButton className="btn-secondary w-full">{t("auth.resendVerification")}</SubmitButton>
    </form>
  );
}
