"use client";

import { useTr } from "#tr";
import { useActionState, useMemo, useState } from "react";
import Link from "next/link";
import { CalendarClock, Plus, Send, Save, Trash2, TriangleAlert, Users } from "lucide-react";
import { CertificateSvg } from "@/components/certificate/CertificateSvg";
import { PersonPicker } from "@/components/PersonPicker";
import { audienceRecipientIds, expandGroupRecipientIds } from "@/lib/services/groups";
import { FormMessage, SubmitButton, type ActionState } from "@/components/ui/client";
import type { ApprovalPolicy, TemplateDesign } from "@/lib/types";
import { saveCertificateAction } from "./actions";
import { AiWriteButton } from "@/components/ai/AiKit";

export interface CertFormDefaults {
  templateId?: string;
  type?: string;
  recipientName?: string;
  recipientEmail?: string | null;
  recipientExternalId?: string | null;
  title?: string;
  description?: string;
  courseName?: string | null;
  courseDuration?: string | null;
  grade?: string | null;
  credentialLevel?: string | null;
  issuerName?: string;
  issuerDesignation?: string;
  issuedAt?: string;
  expiresAt?: string | null;
  metadata?: Record<string, string>;
}

function addYears(date: string, years: number) {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCFullYear(d.getUTCFullYear() + years);
  return d.toISOString().slice(0, 10);
}

export function CertificateForm({
  templates,
  categories,
  org,
  recipients,
  groups = [],
  initialGroupIds = [],
  initialRecipientIds = [],
  defaults,
  certId,
  replaceOf,
  certificateNumber,
  issueBlocked,
  canIssue,
  emailEnabled,
  aiWriting = false,
  approval = { mode: "off", templateIds: [] },
}: {
  /** signatures: who each signature slot names (AV-77) */
  templates: { id: string; name: string; type: string; design: TemplateDesign; signatures?: Record<string, { name: string; designation: string; image: null }> }[];
  categories: { slug: string; name: string }[];
  org: { name: string; logo: string | null };
  recipients: { id: string; name: string; email: string | null; externalId: string | null }[];
  groups?: { id: string; name: string; recipientIds: string[]; childGroupIds?: string[] }[];
  initialGroupIds?: string[];
  initialRecipientIds?: string[];
  defaults: CertFormDefaults;
  certId?: string;
  replaceOf?: string;
  certificateNumber?: string;
  issueBlocked: string | null;
  canIssue: boolean;
  emailEnabled: boolean;
  aiWriting?: boolean;
  approval?: ApprovalPolicy;
}) {
  const tr = useTr();
  const [state, action] = useActionState<ActionState, FormData>(saveCertificateAction, null);
  // controlled so a validation error (React resets uncontrolled fields after submit) never silently re-enables email
  const [sendEmail, setSendEmail] = useState(true);
  const [issueLater, setIssueLater] = useState(false);
  const [scheduledFor, setScheduledFor] = useState("");
  const timeZone = useMemo(() => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC", []);
  const minSchedule = useMemo(() => {
    const d = new Date(Date.now() + 60_000);
    const pad = (n: number) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }, []);
  const today = new Date().toISOString().slice(0, 10);
  const [v, setV] = useState({
    templateId: defaults.templateId ?? templates[0]?.id ?? "",
    type: defaults.type ?? templates[0]?.type ?? categories[0]?.slug ?? "custom",
    recipientName: defaults.recipientName ?? "",
    recipientEmail: defaults.recipientEmail ?? "",
    recipientExternalId: defaults.recipientExternalId ?? "",
    title: defaults.title ?? "",
    description: defaults.description ?? "",
    courseName: defaults.courseName ?? "",
    courseDuration: defaults.courseDuration ?? "",
    grade: defaults.grade ?? "",
    credentialLevel: defaults.credentialLevel ?? "",
    issuerName: defaults.issuerName ?? "",
    issuerDesignation: defaults.issuerDesignation ?? "",
    issuedAt: defaults.issuedAt ?? today,
    expiresAt: defaults.expiresAt ?? addYears(today, 2),
  });
  const [noExpiry, setNoExpiry] = useState(defaults.expiresAt === null && Boolean(certId || replaceOf));
  const [meta, setMeta] = useState<[string, string][]>(Object.entries(defaults.metadata ?? {}));
  const [groupIds, setGroupIds] = useState<string[]>(initialGroupIds.filter((id) => groups.some((g) => g.id === id)));
  const [recipientIds, setRecipientIds] = useState<string[]>(initialRecipientIds.filter((id) => recipients.some((r) => r.id === id)));
  const [excludedIds, setExcludedIds] = useState<string[]>([]);
  const audienceMode = !certId && !replaceOf;
  const audience = useMemo(() => {
    const ids = new Set(audienceRecipientIds(groups.map((group) => ({ ...group, childGroupIds: group.childGroupIds ?? [] })), groupIds, recipientIds, excludedIds));
    return recipients.filter((r) => ids.has(r.id));
  }, [groupIds, recipientIds, excludedIds, groups, recipients]);
  const viaGroupIds = audience.filter((person) => !recipientIds.includes(person.id)).map((person) => person.id);
  const toggleId = (list: string[], id: string, setList: (next: string[]) => void) => setList(list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);
  const set = (k: keyof typeof v) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setV({ ...v, [k]: e.target.value });
  const fe = state?.fieldErrors ?? {};
  const err = (k: string) => (fe[k] ? <p className="mt-1 text-xs text-red-600">{fe[k]}</p> : null);
  const tpl = templates.find((t) => t.id === v.templateId);
  // what the wording assistant may see: certificate details only, never the recipient
  const aiContext = { type: v.type, title: v.title, courseName: v.courseName, courseDuration: v.courseDuration, grade: v.grade, credentialLevel: v.credentialLevel };

  const preview = useMemo(
    () => ({
      certificateNumber: certificateNumber ?? "CERT-2026-PREVIEW0",
      recipientName: v.recipientName || audience[0]?.name || "Recipient Name",
      title: v.title || "Certificate Title",
      description: v.description,
      courseName: v.courseName || v.title || "Course name",
      courseDuration: v.courseDuration || null,
      grade: v.grade || null,
      credentialLevel: v.credentialLevel || null,
      issuedAt: v.issuedAt || today,
      expiresAt: noExpiry ? null : v.expiresAt || null,
      issuerName: v.issuerName || "Issuer Name",
      issuerDesignation: v.issuerDesignation || "Designation",
      organizationName: org.name,
      organizationLogo: org.logo,
      verificationUrl: `https://aiveera.app/verify/${certificateNumber ?? "CERT-2026-PREVIEW0"}`,
      watermark: "PREVIEW",
      signatures: tpl?.signatures,
    }),
    [v, noExpiry, org, certificateNumber, today, audience, tpl],
  );
  const oneOff = v.recipientName.trim().length >= 2 && !audience.some((r) => r.name.toLowerCase() === v.recipientName.trim().toLowerCase() || (v.recipientEmail && r.email === v.recipientEmail.trim().toLowerCase()));
  const audienceCount = audience.length + (audienceMode && oneOff ? 1 : 0);
  // AV-75: several people at once is a bulk batch
  const approvalNeeded = approval.mode === "all" || (approval.mode === "bulk" && audienceCount > 1)
    || (approval.mode === "templates" && approval.templateIds.includes(v.templateId));

  return (
    <form action={action} className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.05fr)]">
      {certId && <input type="hidden" name="certId" value={certId} />}
      {replaceOf && <input type="hidden" name="replaceOf" value={replaceOf} />}
      {audienceMode && groupIds.map((id) => <input key={`g-${id}`} type="hidden" name="groupId" value={id} />)}
      {audienceMode && recipientIds.map((id) => <input key={`r-${id}`} type="hidden" name="recipientId" value={id} />)}
      {audienceMode && excludedIds.map((id) => <input key={`x-${id}`} type="hidden" name="excludeId" value={id} />)}
      <div className="space-y-6">
        <section className="card">
          <div className="card-header"><h2 className="card-title">{tr("Template & type")}</h2></div>
          <div className="card-body grid gap-4 sm:grid-cols-2">
            <div>
              <label className="label">{tr("Template *")}</label>
              <select name="templateId" className="input" value={v.templateId} onChange={(e) => {
                const t = templates.find((x) => x.id === e.target.value);
                setV({ ...v, templateId: e.target.value, type: t?.type ?? v.type });
              }}>
                {templates.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
              </select>
              {err("templateId")}
            </div>
            <div>
              <label className="label">{tr("Certificate type *")}</label>
              <select name="type" className="input" value={v.type} onChange={set("type")}>
                {categories.map((c) => <option key={c.slug} value={c.slug}>{tr(c.name)}</option>)}
              </select>
            </div>
          </div>
        </section>

        <section className="card">
          <div className="card-header">
            <div>
              <h2 className="card-title">{audienceMode ? tr("Audience") : tr("Recipient")}</h2>
              {audienceMode && <p className="text-xs text-slate-500">{tr("Select groups, individual recipients, or both. Each person gets their own certificate.")}</p>}
            </div>
            {!audienceMode && recipients.length > 0 && (<select className="input w-56 py-1.5 text-xs" defaultValue="" onChange={(e) => {
                const r = recipients[Number(e.target.value)];
                if (r) setV({ ...v, recipientName: r.name, recipientEmail: r.email ?? "", recipientExternalId: r.externalId ?? "" });
              }}>
                <option value="">{tr("Pick existing recipient…")}</option>
                {recipients.map((r, i) => <option key={r.id} value={i}>{r.name}{r.email ? ` — ${r.email}` : ""}</option>)}
              </select>)}
          </div>
          <div className="card-body grid gap-4 sm:grid-cols-2">
            {audienceMode && (<div className="space-y-4 sm:col-span-2">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="label mb-0">{tr("Who should receive it")}</p>
                    <p className="hint">{tr("Select groups, search for people, or add someone new. Each person gets their own certificate.")}</p>
                  </div>
                  <span className="shrink-0 rounded-full bg-slate-100 px-2.5 py-1 text-xs font-semibold text-slate-700 tabular-nums">
                    {audienceCount} {audienceCount === 1 ? tr("certificate") : tr("certificates")}
                  </span>
                </div>
                {groups.length > 0 ? (<div className="grid gap-2 sm:grid-cols-2">
                    {groups.map((group) => {
                      const on = groupIds.includes(group.id);
                      const covered = expandGroupRecipientIds(groups.map((item) => ({ ...item, childGroupIds: item.childGroupIds ?? [] })), [group.id]);
                      const names = covered.map((id) => recipients.find((r) => r.id === id)?.name).filter(Boolean);
                      return (
                        <button
                          key={group.id}
                          type="button"
                          onClick={() => toggleId(groupIds, group.id, setGroupIds)}
                          aria-pressed={on}
                          className={`rounded-lg border px-3 py-2.5 text-left transition-colors ${on ? "border-brand-400 bg-brand-50 ring-2 ring-brand-500/20" : "border-line hover:border-slate-300 hover:bg-slate-50"}`}
                        >
                          <span className="flex items-center justify-between gap-2">
                            <span className="flex items-center gap-2 font-medium text-slate-900">
                              <Users className={`h-3.5 w-3.5 ${on ? "text-brand-700" : "text-slate-400"}`} />
                              {group.name}
                            </span>
                            <span className="text-xs text-slate-500 tabular-nums">{covered.length}</span>
                          </span>
                          <span className="mt-1 block truncate text-xs text-slate-500">
                            {names.length ? `${names.slice(0, 3).join(", ")}${names.length > 3 ? ` +${names.length - 3}` : ""}` : tr("No members yet")}
                            {(group.childGroupIds?.length ?? 0) > 0 ? tr(" · includes {0} {1}", group.childGroupIds!.length, group.childGroupIds!.length === 1 ? tr("group") : tr("groups")) : ""}
                          </span>
                        </button>
                      );
                    })}
                  </div>) : (<p className="rounded-lg border border-dashed border-line px-3 py-3 text-xs text-slate-500">
                    {tr("No groups yet. {0} to issue to a cohort in one step.", <Link href="/app/recipients?view=groups" className="font-medium text-brand-700 hover:underline">{tr("Create a group")}</Link>)}
                  </p>)}
                <PersonPicker
                  people={recipients}
                  selectedIds={recipientIds}
                  includedIds={viaGroupIds}
                  onToggle={(id) => toggleId(recipientIds, id, setRecipientIds)}
                  placeholder={tr("Add a person by name or email")}
                />
                {viaGroupIds.length > 0 && (<div>
                    <p className="label">{tr("Included from groups")}</p>
                    <p className="hint mb-2">{tr("Leave someone out of this issue without changing the group.")}</p>
                    <div className="flex flex-wrap gap-1.5">
                      {viaGroupIds.map((id) => {
                        const person = recipients.find((recipient) => recipient.id === id);
                        if (!person) return null;
                        return (
                          <button key={id} type="button" className="rounded-full border border-line bg-white px-2.5 py-1 text-xs text-slate-700 hover:border-red-300 hover:text-red-700" onClick={() => setExcludedIds((current) => current.includes(id) ? current : [...current, id])}>
                            {tr("{0} · Leave out", person.name)}
                          </button>
                        );
                      })}
                    </div>
                  </div>)}
                {excludedIds.length > 0 && (<div>
                    <p className="label">{tr("Left out of this issue")}</p>
                    <div className="flex flex-wrap gap-1.5">
                      {excludedIds.map((id) => {
                        const person = recipients.find((recipient) => recipient.id === id);
                        return (
                          <button key={id} type="button" className="rounded-full border border-amber-200 bg-amber-50 px-2.5 py-1 text-xs text-amber-900" onClick={() => setExcludedIds((current) => current.filter((item) => item !== id))}>
                            {tr("{0} · Put back", person?.name ?? tr("Person"))}
                          </button>
                        );
                      })}
                    </div>
                  </div>)}
              </div>)}
            <div className="sm:col-span-2">
              <label className="label">{audienceMode ? tr("Someone not in the directory") : tr("Recipient name *")}</label>
              <input name="recipientName" className="input" value={v.recipientName} onChange={set("recipientName")} placeholder={tr("John Smith")} />
              {err("recipientName")}
            </div>
            <div>
              <label className="label">{tr("Recipient email")}</label>
              <input name="recipientEmail" type="email" className="input" value={v.recipientEmail} onChange={set("recipientEmail")} placeholder="john@example.com" />
              {err("recipientEmail") ?? <p className="hint">{tr("Never shown on the public verification page.")}</p>}
            </div>
            <div>
              <label className="label">{tr("Recipient ID")}</label>
              <input name="recipientExternalId" className="input" value={v.recipientExternalId} onChange={set("recipientExternalId")} placeholder={tr("STU-10421")} />
            </div>
          </div>
        </section>

        <section className="card">
          <div className="card-header"><h2 className="card-title">{tr("Certificate details")}</h2></div>
          <div className="card-body grid gap-4 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <div className="flex items-center justify-between gap-2">
                <label className="label">{tr("Certificate title *")}</label>
                {aiWriting && <AiWriteButton field="title" value={v.title} context={aiContext} onApply={(text) => setV((p) => ({ ...p, title: text }))} />}
              </div>
              <input name="title" className="input" value={v.title} onChange={set("title")} placeholder={tr("Advanced Web Development")} />
              {err("title")}
            </div>
            <div className="sm:col-span-2">
              <div className="flex items-center justify-between gap-2">
                <label className="label">{tr("Description *")}</label>
                {aiWriting && <AiWriteButton field="description" value={v.description} context={aiContext} onApply={(text) => setV((p) => ({ ...p, description: text }))} />}
              </div>
              <textarea name="description" rows={3} className="input" value={v.description} onChange={set("description")} placeholder={tr("Awarded for successfully completing…")} />
              {err("description")}
            </div>
            <div>
              <label className="label">{tr("Course / program")}</label>
              <input name="courseName" className="input" value={v.courseName} onChange={set("courseName")} placeholder={tr("e.g. Full-Stack Web Development")} />
            </div>
            <div>
              <label className="label">{tr("Course duration")}</label>
              <input name="courseDuration" className="input" value={v.courseDuration} onChange={set("courseDuration")} placeholder={tr("12 weeks")} />
            </div>
            <div>
              <label className="label">{tr("Score / grade")}</label>
              <input name="grade" className="input" value={v.grade} onChange={set("grade")} placeholder="A+" />
            </div>
            <div>
              <label className="label">{tr("Credential level")}</label>
              <input name="credentialLevel" className="input" value={v.credentialLevel} onChange={set("credentialLevel")} placeholder={tr("Professional")} />
            </div>
          </div>
        </section>

        <section className="card">
          <div className="card-header"><h2 className="card-title">{tr("Issuer & validity")}</h2></div>
          <div className="card-body grid gap-4 sm:grid-cols-2">
            <div>
              <label className="label">{tr("Issuer name *")}</label>
              <input name="issuerName" className="input" value={v.issuerName} onChange={set("issuerName")} placeholder={tr("e.g. Sarah Mitchell")} />
              {err("issuerName")}
            </div>
            <div>
              <label className="label">{tr("Issuer designation")}</label>
              <input name="issuerDesignation" className="input" value={v.issuerDesignation} onChange={set("issuerDesignation")} placeholder={tr("Director of Programs")} />
            </div>
            <div>
              <label className="label">{tr("Issue date *")}</label>
              <input name="issuedAt" type="date" className="input" value={v.issuedAt} onChange={set("issuedAt")} />
              {err("issuedAt")}
            </div>
            <div>
              <label className="label">{tr("Expiration date")}</label>
              <input name="expiresAt" type="date" className="input" value={noExpiry ? "" : v.expiresAt ?? ""} onChange={set("expiresAt")} disabled={noExpiry} />
              {err("expiresAt")}
              <div className="mt-2 flex flex-wrap items-center gap-1.5">
                {[1, 2, 3, 5].map((y) => (
                  <button key={y} type="button" className="btn-secondary btn-sm" onClick={() => { setNoExpiry(false); setV({ ...v, expiresAt: addYears(v.issuedAt || today, y) }); }}>
                    +{tr(y)}y
                  </button>
                ))}
                <label className="ml-1 flex items-center gap-1.5 text-xs text-slate-600">
                  <input type="checkbox" name="noExpiry" checked={noExpiry} onChange={(e) => setNoExpiry(e.target.checked)} className="rounded border-slate-300" />
                  {tr("No expiration")}
                </label>
              </div>
            </div>
          </div>
        </section>

        <section className="card">
          <div className="card-header">
            <div>
              <h2 className="card-title">{tr("Additional metadata")}</h2>
              <p className="text-xs text-slate-500">{tr("Custom key/value pairs sealed into the certificate fingerprint.")}</p>
            </div>
            <button type="button" className="btn-secondary btn-sm" onClick={() => setMeta([...meta, ["", ""]])}>
              <Plus className="h-3.5 w-3.5" />{" "}{tr("Add field")}
            </button>
          </div>
          <div className="card-body space-y-2">
            {!meta.length && <p className="text-sm text-slate-400">{tr("No metadata fields.")}</p>}
            {meta.map(([k, val], i) => (
              <div key={i} className="flex gap-2">
                <input name="meta_key" className="input" placeholder={tr("Key (e.g. Credits)")} value={k} onChange={(e) => setMeta(meta.map((m, j) => (j === i ? [e.target.value, m[1]] : m)))} />
                <input name="meta_value" className="input" placeholder={tr("Value")} value={val} onChange={(e) => setMeta(meta.map((m, j) => (j === i ? [m[0], e.target.value] : m)))} />
                <button type="button" className="btn-ghost px-2" onClick={() => setMeta(meta.filter((_, j) => j !== i))} aria-label={tr("Remove field")}>
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            ))}
          </div>
        </section>
      </div>

      <div className="space-y-4 xl:sticky xl:top-20 xl:self-start">
        <div className="card overflow-hidden">
          <div className="card-header">
            <h2 className="card-title">{tr("Live preview")}</h2>
            <span className="text-xs text-slate-500">{tpl?.name}</span>
          </div>
          <div className="bg-slate-100 p-4">
            <div className="overflow-hidden rounded-md shadow-lg ring-1 ring-slate-900/5">
              {tpl && <CertificateSvg design={tpl.design} data={preview} />}
            </div>
          </div>
        </div>
        <div className="card card-body space-y-4">
          {audienceMode && (<div className="rounded-lg border border-line bg-slate-50 px-3 py-2.5">
              <p className="eyebrow">{tr("Audience")}</p>
              <p className="mt-1 text-sm font-semibold text-slate-900">
                {audienceCount === 0 ? tr("Choose who receives this") : audienceCount === 1 ? tr("1 certificate will be created") : tr("{0} certificates will be created", audienceCount)}
              </p>
              <p className="mt-0.5 text-xs text-slate-500">
                {tr("{0} {1} · {2} added individually{3}", groupIds.length, groupIds.length === 1 ? tr("group") : tr("groups"), recipientIds.length, oneOff ? tr(" · 1 new person") : "")}
              </p>
            </div>)}
          {issueBlocked && canIssue && (<div className="flex gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
              <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" /> {issueBlocked}
            </div>)}
          <label className={`flex items-start gap-2 text-sm ${emailEnabled ? "text-slate-700" : "text-slate-400"}`}>
            <input type="checkbox" name="sendEmail" checked={emailEnabled && sendEmail} onChange={(e) => setSendEmail(e.target.checked)} disabled={!emailEnabled} className="mt-0.5 rounded border-slate-300" />
            <span>
              {tr("Email the certificate to the recipient on issue")}
              {!emailEnabled && <span className="block text-xs">{tr("Email delivery requires the Professional plan.")}</span>}
            </span>
          </label>
          <p className="text-xs text-slate-500">
            {tr("On issue, AIVEERA assigns the permanent certificate ID, generates the QR code and verification URL, and seals the data with a SHA-256 fingerprint. Issued certificates are immutable.")}
          </p>
          {canIssue && approvalNeeded && (<p className="rounded-lg bg-brand-50 p-3 text-xs text-brand-950">
              {tr("Your organization requires approval. Certificates are issued and emailed only after someone else approves them.")}
            </p>)}
          {canIssue && !replaceOf && (<div className="space-y-2 rounded-lg border border-line bg-slate-50/70 p-3">
              <label className="flex items-center gap-2 text-sm font-medium text-slate-800">
                <input type="checkbox" checked={issueLater} onChange={(e) => setIssueLater(e.target.checked)} className="rounded border-slate-300" />
                <CalendarClock className="h-4 w-4 text-slate-500" />
                <span>{tr("Issue later (schedule)")}</span>
              </label>
              {issueLater && (<div className="space-y-1.5 pt-1">
                  <input type="datetime-local" name="scheduledFor" value={scheduledFor} min={minSchedule} onChange={(e) => setScheduledFor(e.target.value)} required className="input" />
                  <input type="hidden" name="timeZone" value={timeZone} />
                  <p className="text-[11px] text-slate-500">{tr("Time zone: {0}. Plan & quota are verified at the scheduled time.", timeZone)}</p>
                </div>)}
            </div>)}
          <FormMessage state={state} />
          <div className="flex flex-wrap gap-2">
            {!replaceOf && (<SubmitButton className="btn-secondary flex-1" name="mode" value="draft" pendingText={tr("Saving…")}>
                <Save className="h-4 w-4" /> {audienceCount > 1 ? tr("Save {0} drafts", audienceCount) : tr("Save as draft")}
              </SubmitButton>)}
            {canIssue && issueLater && !replaceOf ? (
              <SubmitButton className="btn-primary flex-1" name="mode" value="schedule" disabled={!scheduledFor} pendingText={tr("Scheduling…")}>
                <CalendarClock className="h-4 w-4" /> {audienceCount > 1 ? tr("Schedule {0} certificates", audienceCount) : tr("Schedule issuance")}
              </SubmitButton>
            ) : canIssue ? (<SubmitButton className="btn-primary flex-1" name="mode" value="issue" disabled={Boolean(issueBlocked)} pendingText={approvalNeeded ? tr("Submitting…") : tr("Issuing…")}>
                <Send className="h-4 w-4" /> {approvalNeeded
                  ? audienceCount > 1 ? tr("Submit {0} for approval", audienceCount) : tr("Submit for approval")
                  : replaceOf ? tr("Issue replacement") : audienceCount > 1 ? tr("Issue {0} certificates", audienceCount) : tr("Issue certificate")}
              </SubmitButton>) : null}
          </div>
        </div>
      </div>
    </form>
  );
}
