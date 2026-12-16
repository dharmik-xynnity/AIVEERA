"use client";

import { useTr } from "#tr";
import { useActionState, useState, useTransition } from "react";
import { KeyRound, LogOut, ShieldCheck, Smartphone, UserRound } from "lucide-react";
import { CopyButton, FormMessage, SubmitButton, type ActionState } from "@/components/ui/client";
import {
  beginMfaSetupAction, changePasswordAction, confirmMfaAction, disableMfaAction, signOutEverywhereAction, updateProfileAction,
} from "@/lib/actions/account";

export function AccountSecurity({ user }: { user: { name: string; email: string; role: string; mfaEnabled: boolean; lastLoginAt: string | null } }) {
  const tr = useTr();
  const [profile, profileAction] = useActionState<ActionState, FormData>(updateProfileAction, null);
  const [pw, pwAction] = useActionState<ActionState, FormData>(changePasswordAction, null);
  const [confirmState, confirmAction] = useActionState<ActionState, FormData>(confirmMfaAction, null);
  const [disableState, disableAction] = useActionState<ActionState, FormData>(disableMfaAction, null);
  const [setup, setSetup] = useState<{ qr: string; secret: string } | null>(null);
  const [pending, start] = useTransition();
  const enabled = user.mfaEnabled || confirmState?.ok;

  return (
    <div className="grid gap-6 xl:grid-cols-2">
      <div className="space-y-6">
        <form action={profileAction} className="card card-body space-y-4">
          <h2 className="card-title flex items-center gap-2"><UserRound className="h-4 w-4 text-slate-400" />{" "}{tr("Profile")}</h2>
          <div><label className="label">{tr("Name")}</label><input name="name" className="input" defaultValue={user.name} placeholder={tr("Your full name")} autoComplete="name" /></div>
          <div><label className="label">{tr("Email")}</label><input className="input" value={user.email} disabled /></div>
          <p className="text-xs text-slate-500">{tr("Role: {0}", tr(user.role))}</p>
          <FormMessage state={profile} />
          <div className="flex justify-end"><SubmitButton>{tr("Save")}</SubmitButton></div>
        </form>
        <form action={pwAction} className="card card-body space-y-4">
          <h2 className="card-title flex items-center gap-2"><KeyRound className="h-4 w-4 text-slate-400" />{" "}{tr("Change password")}</h2>
          <div><label className="label">{tr("Current password")}</label><input name="current" type="password" className="input" autoComplete="current-password" placeholder={tr("Enter your current password")} /></div>
          <div><label className="label">{tr("New password")}</label><input name="password" type="password" className="input" autoComplete="new-password" placeholder={tr("Min. 10 characters, upper & lower case, number, symbol")} /><p className="hint">{tr("Passwords are hashed with bcrypt (cost 12). Changing it signs out all other sessions.")}</p></div>
          <FormMessage state={pw} />
          <div className="flex justify-end"><SubmitButton>{tr("Update password")}</SubmitButton></div>
        </form>
      </div>

      <div className="space-y-6">
        <div className="card card-body space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="card-title flex items-center gap-2"><ShieldCheck className="h-4 w-4 text-slate-400" />{" "}{tr("Two-factor authentication")}</h2>
            <span className={`badge ${enabled ? "bg-emerald-50 text-emerald-700 ring-emerald-600/20" : "bg-slate-100 text-slate-600 ring-slate-500/20"}`}>{enabled ? tr("Enabled") : tr("Disabled")}</span>
          </div>
          <p className="text-sm text-slate-600">{tr("Protect your account with a time-based one-time password (TOTP) from Google Authenticator, Microsoft Authenticator, 1Password or Authy.")}</p>
          {enabled ? (
            <form action={disableAction} className="space-y-3 rounded-lg border border-slate-200 p-4">
              <p className="text-sm text-slate-700">{tr("To disable MFA, enter a current code from your authenticator.")}</p>
              <input name="code" className="input font-mono tracking-widest" placeholder="123456" inputMode="numeric" maxLength={7} />
              <FormMessage state={disableState} />
              <SubmitButton className="btn-secondary">{tr("Disable MFA")}</SubmitButton>
            </form>
          ) : setup ? (
            <form action={confirmAction} className="space-y-4 rounded-lg border border-slate-200 p-4">
              <div className="flex flex-col items-center gap-4 sm:flex-row sm:items-start">
                { }
                <img src={setup.qr} alt={tr("MFA QR code")} className="h-44 w-44 rounded-lg border border-slate-200" />
                <div className="space-y-2 text-sm">
                  <p className="font-medium text-slate-900"><Smartphone className="mr-1 inline h-4 w-4" />{tr("Scan with your authenticator app")}</p>
                  <p className="text-slate-500">{tr("Or enter this key manually:")}</p>
                  <div className="flex items-center gap-1 rounded bg-slate-50 px-2 py-1"><code className="mono text-xs break-all">{setup.secret}</code><CopyButton value={setup.secret} /></div>
                </div>
              </div>
              <div><label className="label">{tr("Enter the 6-digit code to confirm")}</label><input name="code" className="input font-mono tracking-widest" placeholder="123456" inputMode="numeric" maxLength={7} /></div>
              <FormMessage state={confirmState} />
              <SubmitButton>{tr("Verify & enable")}</SubmitButton>
            </form>
          ) : (
            <button className="btn-primary" disabled={pending} onClick={() => start(async () => setSetup(await beginMfaSetupAction()))}><ShieldCheck className="h-4 w-4" />{" "}{tr("Set up MFA")}</button>
          )}
        </div>
        <div className="card card-body space-y-3">
          <h2 className="card-title flex items-center gap-2"><LogOut className="h-4 w-4 text-slate-400" />{" "}{tr("Sessions")}</h2>
          <p className="text-sm text-slate-600">{tr("Sign out of AIVEERA on every device, including this one. Session tokens are invalidated server-side.")}</p>
          <form action={signOutEverywhereAction}><button className="btn-secondary">{tr("Sign out everywhere")}</button></form>
        </div>
      </div>
    </div>
  );
}
