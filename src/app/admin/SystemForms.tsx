"use client";

import { useTr } from "#tr";
import { EmailAiWriter } from "@/components/ai/AiPanels";
import { confirmDialog } from "@/components/ui/dialogs";
import { useActionState, useEffect, useState, useTransition } from "react";
import { FormMessage, SubmitButton, type ActionState } from "@/components/ui/client";
import { FEATURE_LABELS } from "@/lib/defaults";
import type { Category, EmailTemplate, Plan, PlanFeature, PlatformSettings } from "@/lib/types";
import { createPlanAction, runRemindersAction, runRetentionAction, saveCategoryAction, saveEmailTemplateAction, savePlanAction, saveSettingsAction } from "./actions";

export function CategoryRow({ cat }: { cat?: Category }) {
  const tr = useTr();
  const [state, action] = useActionState<ActionState, FormData>(saveCategoryAction, null);
  return (
    <form action={action} className="flex flex-wrap items-center gap-2 border-b border-slate-100 px-5 py-3 last:border-0">
      {cat && <input type="hidden" name="id" value={cat.id} />}
      <input name="name" className="input w-56" defaultValue={cat?.name} placeholder={tr("New category name")} required />
      <input name="description" className="input min-w-[200px] flex-1" defaultValue={cat?.description} placeholder={tr("Description")} />
      {cat && <span className="mono text-xs text-slate-400">{cat.slug}</span>}
      {cat && <label className="flex items-center gap-1.5 text-sm"><input type="checkbox" name="active" defaultChecked={cat.active} className="rounded border-slate-300" />{" "}{tr("Active")}</label>}
      <SubmitButton className={cat ? "btn-secondary btn-sm" : "btn-primary btn-sm"}>{cat ? tr("Save") : tr("Add category")}</SubmitButton>
      {state && <span className={`text-xs ${state.error ? "text-red-600" : "text-emerald-700"}`}>{tr.message(state.error) ?? tr.message(state.message)}</span>}
    </form>
  );
}

/** Edits a plan, or adds one when `plan` is null (then `onDone` runs after it was added). */
export function PlanForm({ plan, onDone, header }: { plan: Plan | null; onDone?: () => void; header?: React.ReactNode }) {
  const tr = useTr();
  const isNew = plan === null;
  const [state, action] = useActionState<ActionState, FormData>(isNew ? createPlanAction : savePlanAction, null);
  useEffect(() => {
    if (isNew && state?.ok) onDone?.();
  }, [isNew, state, onDone]);
  const [price, setPrice] = useState({ monthly: plan?.priceMonthly == null ? "" : String(plan.priceMonthly), yearly: plan?.priceYearly == null ? "" : String(plan.priceYearly) });
  const monthly = Number(price.monthly), yearly = Number(price.yearly);
  // the yearly discount compared with twelve monthly payments; typing one fills the yearly price
  const discount = monthly > 0 && yearly > 0 ? Math.round((1 - yearly / (monthly * 12)) * 1000) / 10 : null;
  const [discountText, setDiscountText] = useState<string | null>(null);
  return (
    <form action={action} className={isNew ? "space-y-3" : "card card-body space-y-3"}>
      {plan && <input type="hidden" name="id" value={plan.id} />}
      {header}
      <div className="flex items-center justify-between gap-3">
        <input name="name" defaultValue={plan?.name} className="input max-w-[240px] font-semibold" placeholder={tr("Plan name, e.g. Growth")} required minLength={2} maxLength={40} />
        {plan && <span className="mono text-xs text-slate-400">{plan.id}</span>}
      </div>
      <input name="description" defaultValue={plan?.description} className="input" placeholder={tr("One-line plan description shown on the pricing page")} />
      <div className="grid grid-cols-2 gap-3">
        <div><label className="label text-xs">{tr("$/month (blank = custom)")}</label><input name="priceMonthly" type="number" min="0" step="0.01" value={price.monthly} onChange={(e) => { setPrice({ ...price, monthly: e.target.value }); setDiscountText(null); }} className="input" placeholder="e.g. 49" /></div>
        <div><label className="label text-xs">{tr("$/year")}</label><input name="priceYearly" type="number" min="0" step="0.01" value={price.yearly} onChange={(e) => { setPrice({ ...price, yearly: e.target.value }); setDiscountText(null); }} className="input" placeholder="e.g. 590" /></div>
        <div className="col-span-2">
          <label className="label text-xs" htmlFor={`discount-${plan?.id ?? "new"}`}>{tr("Yearly discount (%)")}</label>
          <div className="flex items-center gap-2">
            <input id={`discount-${plan?.id ?? "new"}`} type="number" min="0" max="90" step="0.1" className="input w-28" disabled={!(monthly > 0)} value={discountText ?? (discount ?? "")}
              onChange={(e) => {
                setDiscountText(e.target.value);
                const d = Number(e.target.value);
                if (monthly > 0 && e.target.value !== "" && d >= 0 && d <= 90) setPrice({ ...price, yearly: String(Math.round(monthly * 12 * (1 - d / 100) * 100) / 100) });
              }} />
            <p className="hint">{monthly > 0 ? tr("Compared with 12 monthly payments ({0}). Typing a discount fills in the yearly price.", `$${Math.round(monthly * 1200) / 100}`) : tr("Set a monthly price first.")}</p>
          </div>
        </div>
        <div><label className="label text-xs">{tr("Certificates / month (-1 = ∞)")}</label><input name="certificateLimit" type="number" min={-1} defaultValue={plan?.certificateLimit ?? 100} className="input" placeholder={tr("e.g. 1000, or -1 for unlimited")} /></div>
        <div><label className="label text-xs">{tr("Staff seats (-1 = ∞)")}</label><input name="staffLimit" type="number" min={-1} defaultValue={plan?.staffLimit ?? 3} className="input" placeholder={tr("e.g. 5, or -1 for unlimited")} /></div>
        <div className="col-span-2"><label className="label text-xs">{tr("AI credits / month (-1 = ∞, 0 = no AI)")}</label><input name="aiCreditsMonthly" type="number" min={-1} defaultValue={plan?.aiCreditsMonthly ?? 0} className="input" placeholder="e.g. 300" /><p className="hint">{tr("Each AI action uses credits (set per agent in AI configuration). Resets on the 1st of each month.")}</p></div>
      </div>
      <div className="grid grid-cols-2 gap-1.5">
        {(Object.keys(FEATURE_LABELS) as PlanFeature[]).map((f) => (
          <label key={f} className="flex items-center gap-1.5 text-xs text-slate-700"><input type="checkbox" name="features" value={f} defaultChecked={plan?.features.includes(f) ?? false} className="rounded border-slate-300" /> {tr(FEATURE_LABELS[f])}</label>
        ))}
      </div>
      <div className="grid grid-cols-2 gap-3 border-t border-slate-100 pt-3">
        <div>
          <label className="label text-xs" htmlFor={`order-${plan?.id ?? "new"}`}>{tr("Display order")}</label>
          <input id={`order-${plan?.id ?? "new"}`} name="sortOrder" type="number" step={1} defaultValue={plan?.sortOrder ?? ""} className="input" placeholder={tr("After the last plan")} />
          <p className="hint">{tr("Lower comes first on the pricing page (Free 0, Professional 100, Business 200, Enterprise 300). A plan gets the template-library access of the built-in plan placed at or before it.")}</p>
        </div>
        <div className="space-y-2 pt-5">
          <label className="flex items-center gap-1.5 text-xs text-slate-700"><input type="checkbox" name="highlight" defaultChecked={plan?.highlight ?? false} className="rounded border-slate-300" /> {tr("Mark as “Most popular”")}</label>
          {isNew && <label className="flex items-center gap-1.5 text-xs text-slate-700"><input type="checkbox" name="offer" defaultChecked className="rounded border-slate-300" /> {tr("Offer to new customers now")}</label>}
        </div>
      </div>
      <FormMessage state={state} />
      <SubmitButton className="btn-primary btn-sm self-start">{isNew ? tr("Add plan") : tr("Save plan")}</SubmitButton>
    </form>
  );
}

export function EmailTemplateForm({ tpl, ai = false }: { tpl: EmailTemplate; ai?: boolean }) {
  const tr = useTr();
  const [state, action] = useActionState<ActionState, FormData>(saveEmailTemplateAction, null);
  const formId = `email-template-${tpl.key}`;
  return (
    <form id={formId} action={action} className="card card-body space-y-3">
      <input type="hidden" name="key" value={tpl.key} />
      <div className="flex items-start justify-between gap-2">
        <div><p className="font-semibold">{tpl.name}</p><p className="text-xs text-slate-500">{tpl.description}</p></div>
        <span className="mono text-xs text-slate-400">{tpl.key}</span>
      </div>
      {ai && <EmailAiWriter templateKey={tpl.key} formId={formId} />}
      <div><label className="label text-xs">{tr("Subject")}</label><input name="subject" defaultValue={tpl.subject} className="input" placeholder="e.g. Your certificate: {{title}}" /></div>
      <div><label className="label text-xs">{tr("Body")}</label><textarea name="body" rows={7} defaultValue={tpl.body} className="input font-mono text-xs" placeholder={"Hi {{name}},\n\nWrite the message here. Use [[Button label|{{link}}]] to add a button."} /></div>
      <div><label className="label text-xs">{tr("Alternate subject")}</label><input name="subjectB" defaultValue={tpl.subjectB ?? ""} className="input" placeholder={tr("Optional second subject. Half of sends use it.")} /></div>
      <div><label className="label text-xs">{tr("Alternate body")}</label><textarea name="bodyB" rows={5} defaultValue={tpl.bodyB ?? ""} className="input font-mono text-xs" placeholder={tr("Optional second body. Leave blank to always send the first version.")} /></div>
      <p className="text-xs text-slate-500">{tr("Variables:")}{" "}{tpl.variables.map((v) => <code key={v} className="mono mr-1 rounded bg-slate-100 px-1">{`{{${v}}}`}</code>)}{" "}{tr("· Buttons: {0}", <code className="mono">[[Label|{"{{link}}"}]]</code>)}</p>
      <FormMessage state={state} />
      <SubmitButton className="btn-primary btn-sm self-start">{tr("Save template")}</SubmitButton>
    </form>
  );
}

export function PlatformSettingsForm({ settings }: { settings: PlatformSettings }) {
  const tr = useTr();
  const [state, action] = useActionState<ActionState, FormData>(saveSettingsAction, null);
  const [job, setJob] = useState<ActionState>(null);
  const [pending, start] = useTransition();
  const toggle = (name: keyof PlatformSettings, label: string, desc: string) => (
    <label className="flex items-start justify-between gap-4 border-b border-slate-100 py-3 last:border-0">
      <span><span className="block text-sm font-medium">{tr(label)}</span><span className="text-xs text-slate-500">{tr(desc)}</span></span>
      <input type="checkbox" name={name} defaultChecked={Boolean(settings[name])} className="mt-1 h-4 w-4 rounded border-slate-300" />
    </label>
  );
  const num = (name: keyof PlatformSettings, label: string, hint: string) => (
    <div><label className="label text-xs">{tr(label)}</label><input type="number" name={name} defaultValue={Number(settings[name])} className="input" placeholder={tr("Enter a number")} /><p className="hint">{tr(hint)}</p></div>
  );
  return (
    <form action={action} className="grid gap-6 xl:grid-cols-2">
      <div className="card card-body space-y-4">
        <h2 className="card-title">{tr("Platform")}</h2>
        <div className="grid gap-4 sm:grid-cols-3">
          <div><label className="label text-xs">{tr("Platform name")}</label><input name="platformName" defaultValue={settings.platformName} className="input" placeholder={tr("e.g. AIVEERA")} /></div>
          <div><label className="label text-xs">{tr("Support email")}</label><input name="supportEmail" type="email" defaultValue={settings.supportEmail} className="input" placeholder="support@yourcompany.com" /></div>
          <div><label className="label text-xs">{tr("Sales email")}</label><input name="salesEmail" type="email" defaultValue={settings.salesEmail} className="input" placeholder="sales@yourcompany.com" /></div>
        </div>
        <div><label className="label text-xs">{tr("Maintenance / announcement banner")}</label><input name="maintenanceBanner" defaultValue={settings.maintenanceBanner} className="input" placeholder={tr("Leave blank to hide")} /></div>
        <div>
          {toggle("allowRegistration", "Allow new registrations", "Organizations can self-register.")}
          {toggle("requireOrgVerification", "Require organization verification", "Only verified organizations may issue certificates publicly.")}
          {toggle("requireEmailVerification", "Require email verification", "Users must confirm their email before signing in.")}
        </div>
        <div className="rounded-lg bg-slate-50 p-4">
          <p className="text-sm font-medium">{tr("Scheduled jobs")}</p>
          <p className="mt-1 text-xs text-slate-500">{tr("Expiry reminders run daily via {0} (header {1}).", <code className="mono">POST /api/cron/expiry-reminders</code>, <code className="mono">x-cron-secret</code>)}</p>
          <button type="button" className="btn-secondary btn-sm mt-3" disabled={pending} onClick={() => start(async () => setJob(await runRemindersAction()))}>{tr("Run expiry reminders now")}</button>
          <div className="mt-2"><FormMessage state={job} /></div>
        </div>
      </div>
      <div className="card card-body space-y-4">
        <h2 className="card-title">{tr("Security")}</h2>
        {toggle("requireMfaForPlatformAdmins", "Require MFA for platform administrators", "Super administrators must set up an authenticator app before they can use the admin console.")}
        {toggle("enforceMfaForPrivileged", "Enforce MFA for organization administrators", "Organization admins are prompted to enable TOTP MFA.")}
        <div className="grid gap-4 sm:grid-cols-2">
          {num("sessionHours", "Session lifetime (hours)", "JWT session expiry.")}
          {num("passwordMinLength", "Minimum password length", "Plus upper, lower, number, symbol.")}
          {num("maxFailedLogins", "Lockout after failed sign-ins", "Account locks for 15 minutes.")}
          {num("verifyRateLimitPerMinute", "Public verify limit / IP / min", "Applies to the verification page.")}
          {num("apiRateLimitPerMinute", "API limit / key / min", "Authenticated API requests.")}
          {num("notFoundThreshold", "Enumeration alert threshold", "Failed lookups per IP before flagging.")}
        </div>
        {toggle("errorAlertsEnabled", "Email alerts for new errors", "Sends the support email an alert when a new kind of error appears (at most one per error per hour). See System health.")}
      </div>
      <div className="card card-body space-y-4 xl:col-span-2">
        <div>
          <h2 className="card-title">{tr("PDF signing")}</h2>
          <p className="text-xs text-slate-500">{tr("Certificate PDFs carry a digital signature that PDF readers check. The signing certificate is managed below.")}</p>
        </div>
        {toggle("pdfSigningEnabled", "Sign certificate PDFs", "Adds a PAdES digital signature to every issued certificate PDF. Turn off only to troubleshoot.")}
        <div>
          <label className="label text-xs">{tr("Time-stamp authority (RFC 3161)")}</label>
          <input name="pdfTsaUrl" defaultValue={settings.pdfTsaUrl ?? ""} className="input" placeholder="http://timestamp.digicert.com" />
          <p className="hint">{tr("Time-stamps keep signatures valid after the signing certificate expires. Leave empty to sign without a time-stamp.")}</p>
        </div>
      </div>
      <div className="card card-body space-y-4 xl:col-span-2">
        <div>
          <h2 className="card-title">{tr("Data retention")}</h2>
          <p className="text-xs text-slate-500">{tr("Older records are removed by the daily retention job ({0}, header {1}). 0 keeps records forever; the minimum otherwise is 30 days.", <code className="mono">POST /api/cron/retention</code>, <code className="mono">x-cron-secret</code>)}</p>
        </div>
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-5">
          {num("retentionAuditDays", "Audit log (days)", "Default 1095 (3 years).")}
          {num("retentionVerificationDays", "Verification log (days)", "Default 365.")}
          {num("retentionEmailDays", "Email outbox (days)", "Default 180.")}
          {num("retentionWebhookDays", "Webhook deliveries (days)", "Default 90.")}
          {num("retentionDeletedDays", "Hide deleted records from restore (days)", "Default 90. 0 keeps restorable forever.")}
        </div>
        {toggle("retentionArchive", "Archive before deleting", "Writes removed records to a compressed file in data/archives so they can be restored or kept offline.")}
        <RetentionRunner />
      </div>
      <div className="xl:col-span-2"><FormMessage state={state} /><div className="mt-3 flex justify-end"><SubmitButton>{tr("Save settings")}</SubmitButton></div></div>
    </form>
  );
}

function RetentionRunner() {
  const tr = useTr();
  const [msg, setMsg] = useState<ActionState>(null);
  const [pending, start] = useTransition();
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-lg bg-slate-50 p-3">
      <button type="button" className="btn-secondary btn-sm" disabled={pending}
        onClick={async () => { if (await confirmDialog({ title: tr("Run data retention now?"), message: tr("Old logs are removed (and archived if archiving is on), and old soft-deleted records are hidden from restore."), confirmLabel: tr("Run retention"), danger: true })) start(async () => setMsg(await runRetentionAction())); }}>
        {pending ? tr("Running…") : tr("Run retention now")}
      </button>
      <span className="text-xs text-slate-500">{tr("Uses the saved settings — save first if you changed them.")}</span>
      <div className="w-full"><FormMessage state={msg} /></div>
    </div>
  );
}
