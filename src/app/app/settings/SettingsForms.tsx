"use client";

import { useTr } from "#tr";
import { useActionState, useEffect, useState, useTransition } from "react";
import { confirmDialog } from "@/components/ui/dialogs";
import { ImagePlus } from "lucide-react";
import { CopyButton, FormMessage, SubmitButton, type ActionState } from "@/components/ui/client";
import type { ApprovalPolicy, Organization } from "@/lib/types";
import { FormSection } from "@/components/ui";
import { CountrySelect } from "@/components/CountrySelect";
import type { CountryOption } from "@/lib/services/countries";
import { updateApprovalAction, updateBrandingAction, updateNotificationsAction, updateOrgAction, verifyDomainAction } from "./actions";

export function OrgProfileForm({ org, countries }: { org: Organization; countries: CountryOption[] }) {
  const tr = useTr();
  const [state, action] = useActionState<ActionState, FormData>(updateOrgAction, null);
  const [logo, setLogo] = useState<string | null>(org.logo);
  const [newLogo, setNewLogo] = useState("");
  const [remove, setRemove] = useState(false);
  return (
    <form action={action}>
      <input type="hidden" name="logo" value={newLogo} />
      {remove && <input type="hidden" name="removeLogo" value="1" />}
      <FormSection title={tr("Organization details")} description={tr("Legal identity shown on certificates and on the public verification page.")}>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="sm:col-span-2"><label className="label">{tr("Organization name *")}</label><input name="name" className="input" defaultValue={org.name} required placeholder={tr("e.g. ABC Training Institute")} /></div>
          <div><label className="label">{tr("Registration number")}</label><input name="registrationNumber" className="input" defaultValue={org.registrationNumber} placeholder={tr("Company / accreditation no.")} /></div>
          <div><label className="label">{tr("Organization ID")}</label><input className="input mono" value={org.orgCode} disabled /></div>
          <div className="sm:col-span-2"><label className="label">{tr("About")}</label><textarea name="description" rows={3} className="input" defaultValue={org.description} placeholder={tr("Describe your organization, accreditations and programs for verifiers.")} /><p className="hint">{tr("A short description for verifiers. Max 1,000 characters.")}</p></div>
        </div>
      </FormSection>
      <FormSection title={tr("Contact information")} description={tr("How recipients and verifiers can reach your organization.")}>
        <div className="grid gap-4 sm:grid-cols-2">
          <div><label className="label">{tr("Website")}</label><input name="website" className="input" defaultValue={org.website} placeholder="https://" /></div>
          <div><label className="label">{tr("Contact email")}</label><input name="email" type="email" className="input" defaultValue={org.email} placeholder="certificates@yourorg.com" /></div>
          <div><label className="label">{tr("Phone")}</label><input name="phone" type="tel" className="input" defaultValue={org.phone} placeholder="+1 (555) 010-2030" /></div>
          <div><label className="label" htmlFor="org-country">{tr("Country")}</label><CountrySelect id="org-country" countries={countries} defaultValue={org.country} /></div>
          <div className="sm:col-span-2"><label className="label">{tr("Address")}</label><input name="address" className="input" defaultValue={org.address} placeholder={tr("Street, city, state, postal code")} /></div>
        </div>
      </FormSection>
      <FormSection
        title={tr("Logo")}
        description={tr("Used on certificates, verification pages and emails. Transparent PNG, square, at least 256 px.")}
        footer={<><FormMessage state={state} /><SubmitButton>{tr("Save changes")}</SubmitButton></>}
      >
        <div className="flex flex-wrap items-center gap-5">
          <div className="flex h-24 w-24 items-center justify-center rounded-lg border border-dashed border-line-strong bg-slate-50">
            { }
            {logo && !remove ? <img src={logo} alt={tr("Logo")} className="max-h-20 max-w-20 object-contain" /> : <span className="text-xs text-slate-400">{tr("No logo")}</span>}
          </div>
          <div className="flex flex-wrap gap-2">
            <label className="btn-secondary cursor-pointer">
              <ImagePlus className="h-4 w-4" />{" "}{tr("Upload image")}
              <input type="file" accept="image/png,image/jpeg" className="hidden" onChange={(e) => {
                const f = e.target.files?.[0];
                if (!f) return;
                if (f.size > 1_000_000) { void confirmDialog({ title: tr("Logo must be under 1 MB"), message: tr("Choose a smaller PNG or JPEG image."), confirmLabel: tr("OK") }); return; }
                const r = new FileReader();
                r.onload = () => { setLogo(String(r.result)); setNewLogo(String(r.result)); setRemove(false); };
                r.readAsDataURL(f);
              }} />
            </label>
            {logo && !remove && <button type="button" className="btn-ghost text-red-600" onClick={() => setRemove(true)}>{tr("Remove")}</button>}
          </div>
          <div className="ml-auto rounded-md border border-line bg-slate-50 px-3 py-2 text-xs text-slate-600">
            {tr("Verification status: {0}", <b className="capitalize">{tr(org.verificationStatus)}</b>)}
            {org.verificationNote && <p className="mt-1">{org.verificationNote}</p>}
          </div>
        </div>
      </FormSection>
    </form>
  );
}

export function BrandingForm({ org, domainToken, canBrand, canDomain }: { org: Organization; domainToken: string; canBrand: boolean; canDomain: boolean }) {
  const tr = useTr();
  const [state, action] = useActionState<ActionState, FormData>(updateBrandingAction, null);
  const [vstate, setV] = useState<ActionState>(null);
  const [pending, start] = useTransition();
  const [primary, setPrimary] = useState(org.branding.primaryColor);
  const [accent, setAccent] = useState(org.branding.accentColor);
  return (
    <form action={action} className="grid gap-6 lg:grid-cols-2">
      <div className="card card-body space-y-4">
        <h2 className="card-title">{tr("Brand identity")}</h2>
        <fieldset disabled={!canBrand} className="space-y-4 disabled:opacity-60">
          <div className="grid grid-cols-2 gap-4">
            <div><label className="label">{tr("Primary color")}</label><div className="flex gap-2"><input type="color" value={primary} onChange={(e) => setPrimary(e.target.value)} className="h-10 w-12 rounded border border-slate-300" /><input name="primaryColor" className="input mono" value={primary} onChange={(e) => setPrimary(e.target.value)} /></div></div>
            <div><label className="label">{tr("Accent color")}</label><div className="flex gap-2"><input type="color" value={accent} onChange={(e) => setAccent(e.target.value)} className="h-10 w-12 rounded border border-slate-300" /><input name="accentColor" className="input mono" value={accent} onChange={(e) => setAccent(e.target.value)} /></div></div>
          </div>
          <div><label className="label">{tr("Verification page headline")}</label><input name="verifyHeadline" className="input" defaultValue={org.branding.verifyHeadline} placeholder={tr("Official credential verification")} /></div>
          <div><label className="label">{tr("Email footer")}</label><input name="emailFooter" className="input" defaultValue={org.branding.emailFooter} placeholder={tr("Your Organization · Accredited by…")} /></div>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="hidePoweredBy" defaultChecked={org.branding.hidePoweredBy} disabled={!canDomain} className="rounded border-slate-300" />{" "}{tr("White-label: hide “Verified by AIVEERA” footer (Business)")}</label>
        </fieldset>
        <div className="overflow-hidden rounded-lg border border-slate-200">
          <div className="h-2" style={{ background: primary }} />
          <div className="p-4 text-sm">
            <p className="font-semibold" style={{ color: primary }}>{tr("Preview — {0}", org.name)}</p>
            <button type="button" className="mt-2 rounded-md px-3 py-1.5 text-xs font-semibold text-white" style={{ background: accent }}>{tr("View certificate")}</button>
          </div>
        </div>
      </div>
      <div className="card card-body space-y-4">
        <h2 className="card-title">{tr("Custom verification domain")}</h2>
        <p className="text-sm text-slate-500">{tr("Serve verification pages from your own domain, e.g. {0}.", <code className="mono">verify.yourorg.com</code>)}</p>
        <fieldset disabled={!canDomain} className="space-y-3 disabled:opacity-60">
          <input name="customDomain" className="input mono" defaultValue={org.customDomain ?? ""} placeholder="verify.yourorg.com" />
          {org.customDomain && (
            <div className="space-y-2 rounded-lg bg-slate-50 p-3 text-xs text-slate-600">
              <p>{tr("1. Add a DNS {0} record:", <b>{tr("TXT")}</b>)}</p>
              <div className="flex items-center gap-2 rounded border border-slate-200 bg-white px-2 py-1"><code className="mono flex-1">_aiveera.{org.customDomain}</code></div>
              <div className="flex items-center gap-2 rounded border border-slate-200 bg-white px-2 py-1"><code className="mono flex-1">aiveera-verify={domainToken}</code><CopyButton value={`aiveera-verify=${domainToken}`} /></div>
              <p>{tr("2. Add a {0} from {1} to {2}", <b>{tr("CNAME")}</b>, <code className="mono">{org.customDomain}</code>, <code className="mono">verify.aiveera.io</code>)}</p>
              <div className="flex items-center justify-between pt-1">
                <span>{tr("Status: {0}", <b className={org.customDomainVerified ? "text-emerald-700" : "text-amber-700"}>{org.customDomainVerified ? tr("Verified") : tr("Pending verification")}</b>)}</span>
                {!org.customDomainVerified && <button type="button" className="btn-secondary btn-sm" disabled={pending} onClick={() => start(async () => setV(await verifyDomainAction()))}>{tr("Check DNS")}</button>}
              </div>
              <FormMessage state={vstate} />
            </div>
          )}
        </fieldset>
        {!canDomain && <p className="text-xs text-amber-700">{tr("Custom domains are available on Business and Enterprise.")}</p>}
      </div>
      <div className="lg:col-span-2">
        <FormMessage state={state} />
        <div className="mt-3 flex justify-end"><SubmitButton disabled={!canBrand}>{tr("Save branding")}</SubmitButton></div>
      </div>
    </form>
  );
}

export function NotificationsForm({ org, emailEnabled }: { org: Organization; emailEnabled: boolean }) {
  const tr = useTr();
  const [state, action] = useActionState<ActionState, FormData>(updateNotificationsAction, null);
  const s = org.settings;
  const row = (name: string, label: string, desc: string, checked: boolean) => (
    <label className="flex items-start justify-between gap-4 border-b border-slate-100 py-4 last:border-0">
      <span><span className="block text-sm font-medium text-slate-900">{tr(label)}</span><span className="text-xs text-slate-500">{tr(desc)}</span></span>
      <input type="checkbox" name={name} defaultChecked={checked} className="mt-1 h-4 w-4 rounded border-slate-300" />
    </label>
  );
  return (
    <form action={action} className="card card-body max-w-3xl">
      {!emailEnabled && <p className="mb-3 rounded-lg bg-amber-50 p-3 text-sm text-amber-800">{tr("Email delivery is not included in your plan — preferences are saved but emails will not be sent.")}</p>}
      {row("sendIssueEmail", "Certificate issued", "Email recipients their certificate, ID, verification link and download link.", s.sendIssueEmail)}
      {row("notifyOnRevoke", "Certificate revoked", "Notify recipients when one of their certificates is revoked.", s.notifyOnRevoke)}
      {row("expiryReminders", "Expiry reminders", "Remind recipients before their certificate expires.", s.expiryReminders)}
      {row("publicRevocationReason", "Show revocation reasons publicly", "Display the revocation reason on the public verification page (can be overridden per certificate).", s.publicRevocationReason)}
      <div className="py-4">
        <label className="label">{tr("Reminder schedule (days before expiry)")}</label>
        <input name="reminderDays" className="input max-w-xs" defaultValue={s.reminderDays.join(", ")} placeholder="30, 7" />
        <p className="hint">{tr("Comma-separated, e.g. 30, 7 or a custom period such as 60, 14, 1.")}</p>
      </div>
      <FormMessage state={state} />
      <div className="mt-3 flex justify-end"><SubmitButton>{tr("Save preferences")}</SubmitButton></div>
    </form>
  );
}

/** Approval before issuing (AV-75). */
export function ApprovalSettingsForm({ policy, templates, approvers }: { policy: ApprovalPolicy; templates: { id: string; name: string }[]; approvers: number }) {
  const tr = useTr();
  const [state, action, isPending] = useActionState<ActionState, FormData>(updateApprovalAction, null);
  const [mode, setMode] = useState<ApprovalPolicy["mode"]>(policy.mode);
  const [, startTransition] = useTransition();
  useEffect(() => { setMode(policy.mode); }, [policy.mode]);
  const options: { value: ApprovalPolicy["mode"]; label: string; desc: string }[] = [
    { value: "off", label: "Off", desc: "Anyone allowed to issue certificates issues them straight away." },
    { value: "all", label: "All certificates", desc: "Every certificate, bulk batch, replacement and API request waits for approval." },
    { value: "bulk", label: "Bulk batches only", desc: "Bulk uploads and certificates issued to several people at once wait for approval as one batch." },
    { value: "templates", label: "Certain templates", desc: "Only certificates that use the templates you choose wait for approval." },
  ];
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        const fd = new FormData(e.currentTarget);
        startTransition(() => action(fd));
      }}
      className="card card-body max-w-3xl space-y-4"
    >
      <fieldset>
        <legend className="text-sm font-medium text-slate-900">{tr("Require approval before issuing")}</legend>
        <div className="mt-2 divide-y divide-slate-100">
          {options.map((o) => (
            <label key={o.value} className="flex items-start gap-3 py-3">
              <input type="radio" name="mode" value={o.value} checked={mode === o.value} onChange={() => setMode(o.value)} className="mt-1 h-4 w-4 border-slate-300" />
              <span><span className="block text-sm font-medium text-slate-900">{tr(o.label)}</span><span className="text-xs text-slate-500">{tr(o.desc)}</span></span>
            </label>
          ))}
        </div>
      </fieldset>
      {mode === "templates" && (
        <div>
          <p className="label">{tr("Templates that need approval")}</p>
          {templates.length ? (
            <div className="grid gap-2 sm:grid-cols-2">
              {templates.map((t) => (
                <label key={t.id} className="flex items-center gap-2 text-sm text-slate-700">
                  <input type="checkbox" name="templateId" value={t.id} defaultChecked={policy.templateIds.includes(t.id)} className="rounded border-slate-300" />
                  {t.name}
                </label>
              ))}
            </div>
          ) : <p className="text-sm text-slate-500">{tr("You have no active templates yet.")}</p>}
        </div>
      )}
      <div className="rounded-lg bg-slate-50 p-3 text-xs text-slate-600">
        <p>{tr("Approvers are organization admins and staff allowed to approve certificates (Team). Nobody can approve a request they made themselves.")}</p>
        <p className="mt-1">{tr("{0} people can approve now.", approvers)}</p>
        {mode !== "off" && approvers < 2 && <p className="mt-1 font-medium text-amber-700">{tr("Add a second approver in Team, or requests made by your only approver cannot be approved.")}</p>}
      </div>
      <FormMessage state={state} />
      <div className="flex justify-end"><button type="submit" disabled={isPending} className="btn-primary">{isPending ? tr("Saving…") : tr("Save approval settings")}</button></div>
    </form>
  );
}
