"use client";

import { useTr } from "#tr";
import { useActionState, useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { CalendarClock, Pause, Play, Plus, Trash2 } from "lucide-react";
import { FormMessage, SubmitButton, type ActionState } from "@/components/ui/client";
import type { IssuanceSchedule } from "@/lib/services/scheduled-issuance";
import {
  cancelScheduledBatchAction,
  cancelScheduledCertAction,
  createRecurringScheduleAction,
  rescheduleCertAction,
  setScheduleStatusAction,
} from "./actions";

interface ScheduledCertRow {
  id: string;
  certificateNumber: string;
  title: string;
  recipientName: string;
  scheduledFor: string | null;
  scheduleTimezone: string | null;
  approved?: boolean;
}

interface ScheduledBatchRow {
  id: string;
  total: number;
  scheduledFor: string | null;
  scheduleTimezone: string | null;
  approved?: boolean;
}

function formatScheduledAt(iso: string | null, timeZone: string | null) {
  if (!iso) return "";
  try {
    return new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: timeZone || "UTC" }).format(new Date(iso));
  } catch {
    return new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" }).format(new Date(iso));
  }
}

export function ScheduledClient({
  orgName,
  groups,
  templates,
  schedules,
  certs,
  batches,
  emailEnabled,
}: {
  orgName: string;
  groups: { id: string; name: string }[];
  templates: { id: string; name: string; type: string }[];
  schedules: IssuanceSchedule[];
  certs: ScheduledCertRow[];
  batches: ScheduledBatchRow[];
  emailEnabled: boolean;
}) {
  const tr = useTr();
  const [state, action] = useActionState<ActionState, FormData>(createRecurringScheduleAction, null);
  const [showNew, setShowNew] = useState(false);
  const [pending, start] = useTransition();
  const [err, setErr] = useState<string | null>(null);
  const [editingCert, setEditingCert] = useState<string | null>(null);
  const [newWhen, setNewWhen] = useState("");
  const timeZone = useMemo(() => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC", []);
  const minSchedule = useMemo(() => {
    const d = new Date(Date.now() + 60_000);
    const pad = (n: number) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }, []);

  const groupName = (id: string) => groups.find((g) => g.id === id)?.name ?? id;
  const tplName = (id: string) => templates.find((t) => t.id === id)?.name ?? id;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-slate-900">{tr("Scheduled & recurring issuance")}</h1>
          <p className="text-sm text-slate-500">{tr("Manage upcoming one-time issuances and recurring compliance schedules.")}</p>
        </div>
        <button type="button" className="btn-primary" onClick={() => setShowNew((v) => !v)}>
          <Plus className="h-4 w-4" /> {tr("New recurring schedule")}
        </button>
      </div>

      {err && <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{err}</div>}

      {showNew && (
        <form action={action} className="card card-body space-y-4">
          <h2 className="text-base font-semibold text-slate-900">{tr("Create recurring schedule")}</h2>
          <input type="hidden" name="timeZone" value={timeZone} />
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="block space-y-1 text-sm">
              <span className="font-medium text-slate-700">{tr("Recipient group")}</span>
              <select name="groupId" required className="input">
                {groups.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
              </select>
            </label>
            <label className="block space-y-1 text-sm">
              <span className="font-medium text-slate-700">{tr("Template")}</span>
              <select name="templateId" required className="input">
                {templates.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
              </select>
            </label>
            <label className="block space-y-1 text-sm">
              <span className="font-medium text-slate-700">{tr("Certificate title")}</span>
              <input name="title" required className="input" placeholder={tr("Annual Compliance Training")} />
            </label>
            <label className="block space-y-1 text-sm">
              <span className="font-medium text-slate-700">{tr("Issuer name")}</span>
              <input name="issuerName" required defaultValue={orgName} className="input" />
            </label>
            <label className="block space-y-1 text-sm sm:col-span-2">
              <span className="font-medium text-slate-700">{tr("Description")}</span>
              <input name="description" className="input" placeholder={tr("Awarded for completing annual compliance training.")} />
            </label>
            <div className="flex gap-2">
              <label className="block flex-1 space-y-1 text-sm">
                <span className="font-medium text-slate-700">{tr("Repeat every")}</span>
                <input name="intervalCount" type="number" min={1} max={60} defaultValue={1} required className="input" />
              </label>
              <label className="block flex-1 space-y-1 text-sm">
                <span className="font-medium text-slate-700">{tr("Unit")}</span>
                <select name="intervalUnit" className="input">
                  <option value="years">{tr("Years")}</option>
                  <option value="months">{tr("Months")}</option>
                </select>
              </label>
            </div>
            <label className="block space-y-1 text-sm">
              <span className="font-medium text-slate-700">{tr("Expiry offset (months, optional)")}</span>
              <input name="expiryMonths" type="number" min={1} max={120} className="input" placeholder="12" />
            </label>
            <label className="block space-y-1 text-sm">
              <span className="font-medium text-slate-700">{tr("First run ({0})", timeZone)}</span>
              <input name="firstRunAt" type="datetime-local" min={minSchedule} required className="input" />
            </label>
            <label className="flex items-center gap-2 self-end pb-2 text-sm text-slate-700">
              <input type="checkbox" name="sendEmail" defaultChecked={emailEnabled} disabled={!emailEnabled} className="rounded border-slate-300" />
              <span>{tr("Email recipients on issue")}</span>
            </label>
          </div>
          <FormMessage state={state} />
          <div className="flex justify-end gap-2">
            <button type="button" className="btn-secondary" onClick={() => setShowNew(false)}>{tr("Close")}</button>
            <SubmitButton className="btn-primary" pendingText={tr("Saving…")}>{tr("Create schedule")}</SubmitButton>
          </div>
        </form>
      )}

      <section className="card overflow-hidden">
        <div className="border-b border-line px-4 py-3">
          <h2 className="text-sm font-semibold text-slate-900">{tr("Recurring schedules")}</h2>
        </div>
        {schedules.length === 0 ? (
          <p className="p-4 text-sm text-slate-500">{tr("No recurring schedules yet.")}</p>
        ) : (
          <div className="divide-y divide-line">
            {schedules.map((s) => (
              <div key={s.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-sm">
                <div>
                  <div className="font-medium text-slate-900">{s.title}</div>
                  <div className="text-xs text-slate-500">
                    {groupName(s.groupId)} · {tplName(s.templateId)} · {tr("Every {0} {1}", s.intervalCount, s.intervalUnit)} · {tr("Next:")} {formatScheduledAt(s.nextRunAt, s.timezone)} ({s.timezone})
                  </div>
                  {s.pausedReason && <div className="mt-1 text-xs text-amber-700">{s.pausedReason}</div>}
                </div>
                <div className="flex items-center gap-2">
                  <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${s.status === "active" ? "bg-emerald-50 text-emerald-700" : s.status === "paused" ? "bg-amber-50 text-amber-700" : "bg-slate-100 text-slate-600"}`}>
                    {s.status}
                  </span>
                  {s.status === "active" && (
                    <button type="button" disabled={pending} className="btn-secondary py-1 text-xs" onClick={() => start(async () => { const r = await setScheduleStatusAction(s.id, "paused"); if (r.error) setErr(r.error); })}>
                      <Pause className="h-3.5 w-3.5" /> {tr("Pause")}
                    </button>
                  )}
                  {s.status === "paused" && (
                    <button type="button" disabled={pending} className="btn-secondary py-1 text-xs" onClick={() => start(async () => { const r = await setScheduleStatusAction(s.id, "active"); if (r.error) setErr(r.error); })}>
                      <Play className="h-3.5 w-3.5" /> {tr("Resume")}
                    </button>
                  )}
                  {s.status !== "canceled" && (
                    <button type="button" disabled={pending} className="btn-secondary py-1 text-xs text-red-600" onClick={() => start(async () => { const r = await setScheduleStatusAction(s.id, "canceled"); if (r.error) setErr(r.error); })}>
                      <Trash2 className="h-3.5 w-3.5" /> {tr("Cancel")}
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="card overflow-hidden">
        <div className="border-b border-line px-4 py-3">
          <h2 className="text-sm font-semibold text-slate-900">{tr("Scheduled certificates")}</h2>
        </div>
        {certs.length === 0 ? (
          <p className="p-4 text-sm text-slate-500">{tr("No scheduled certificates.")}</p>
        ) : (
          <div className="divide-y divide-line">
            {certs.map((c) => (
              <div key={c.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-sm">
                <div>
                  <Link href={`/app/certificates/${c.id}`} className="font-medium text-brand-700 hover:underline">{c.certificateNumber}</Link>
                  <span className="ml-2 text-slate-900">{c.title}</span>
                  {c.approved && <span className="ml-2 rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-700">{tr("Approved")}</span>}
                  <div className="text-xs text-slate-500">
                    {c.recipientName} · {formatScheduledAt(c.scheduledFor, c.scheduleTimezone)} ({c.scheduleTimezone ?? "UTC"})
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {editingCert === c.id ? (
                    <>
                      <input type="datetime-local" min={minSchedule} value={newWhen} onChange={(e) => setNewWhen(e.target.value)} className="input py-1 text-xs" />
                      <button type="button" disabled={pending || !newWhen} className="btn-primary py-1 text-xs" onClick={() => start(async () => { const r = await rescheduleCertAction(c.id, newWhen, timeZone); if (r.error) setErr(r.error); else setEditingCert(null); })}>
                        {tr("Save")}
                      </button>
                      <button type="button" className="btn-secondary py-1 text-xs" onClick={() => setEditingCert(null)}>{tr("Cancel")}</button>
                    </>
                  ) : (
                    <>
                      <button type="button" className="btn-secondary py-1 text-xs" onClick={() => { setEditingCert(c.id); setNewWhen(""); }}>
                        <CalendarClock className="h-3.5 w-3.5" /> {tr("Reschedule")}
                      </button>
                      <button type="button" disabled={pending} className="btn-secondary py-1 text-xs text-red-600" onClick={() => start(async () => { const r = await cancelScheduledCertAction(c.id); if (r.error) setErr(r.error); })}>
                        {tr("Move to draft")}
                      </button>
                    </>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="card overflow-hidden">
        <div className="border-b border-line px-4 py-3">
          <h2 className="text-sm font-semibold text-slate-900">{tr("Scheduled bulk batches")}</h2>
        </div>
        {batches.length === 0 ? (
          <p className="p-4 text-sm text-slate-500">{tr("No scheduled batches.")}</p>
        ) : (
          <div className="divide-y divide-line">
            {batches.map((b) => (
              <div key={b.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-sm">
                <div>
                  <Link href={`/app/bulk/${b.id}`} className="font-medium text-brand-700 hover:underline">{b.id}</Link>
                  <div className="text-xs text-slate-500">
                    {tr("{0} certificates", b.total)} · {formatScheduledAt(b.scheduledFor, b.scheduleTimezone)} ({b.scheduleTimezone ?? "UTC"})
                  </div>
                </div>
                <button type="button" disabled={pending} className="btn-secondary py-1 text-xs text-red-600" onClick={() => start(async () => { const r = await cancelScheduledBatchAction(b.id); if (r.error) setErr(r.error); })}>
                  {tr("Cancel batch")}
                </button>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
