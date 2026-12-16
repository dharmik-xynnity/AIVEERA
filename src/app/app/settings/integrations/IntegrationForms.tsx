"use client";

import { useTr } from "#tr";
import { useActionState, useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Pencil, Plug, Plus, RotateCcw, Trash2 } from "lucide-react";
import { CopyButton, FormMessage, Modal, SubmitButton, type ActionState } from "@/components/ui/client";
import { confirmDialog } from "@/components/ui/dialogs";
import { API_PLATFORMS, PLATFORM_LABELS, platformDefaults } from "@/lib/lms/platforms";
import type { LmsPlatform } from "@/lib/types";
import { formatDateTime } from "@/lib/utils";
import {
  createIntegrationAction, deleteCourseAction, deleteIntegrationAction, retryIssuanceAction, saveCourseAction, testIntegrationAction, updateIntegrationAction,
} from "./actions";

export function CreateIntegrationForm({ enabled }: { enabled: boolean }) {
  const tr = useTr();
  const [state, action] = useActionState<ActionState, FormData>(createIntegrationAction, null);
  const [platform, setPlatform] = useState<LmsPlatform>("moodle");
  return (
    <form action={action} className="card card-body h-fit space-y-4">
      <div>
        <h2 className="card-title">{tr("Add a connection")}</h2>
        <p className="text-sm text-slate-500">{tr("One connection per LMS site.")}</p>
      </div>
      <div>
        <label className="label">{tr("LMS")}</label>
        <select name="platform" className="input" value={platform} onChange={(e) => setPlatform(e.target.value as LmsPlatform)} disabled={!enabled}>
          {(Object.keys(PLATFORM_LABELS) as LmsPlatform[]).map((p) => <option key={p} value={p}>{tr(PLATFORM_LABELS[p])}</option>)}
        </select>
      </div>
      <div>
        <label className="label">{tr("Name")}</label>
        <input name="name" className="input" required minLength={2} maxLength={80} placeholder={platform === "canvas" ? tr("e.g. Canvas – Academy") : tr("e.g. Moodle – Training portal")} disabled={!enabled} />
      </div>
      <FormMessage state={state} />
      <SubmitButton className="btn-primary w-full" disabled={!enabled}><Plus className="h-4 w-4" />{" "}{tr("Add connection")}</SubmitButton>
    </form>
  );
}

export interface IntegrationView {
  id: string;
  name: string;
  platform: LmsPlatform;
  issuer: string;
  clientId: string;
  deploymentIds: string[];
  authLoginUrl: string;
  authTokenUrl: string;
  jwksUrl: string;
  apiBaseUrl: string | null;
  hasToken: boolean;
  apiTokenHint: string | null;
  syncEnabled: boolean;
  active: boolean;
  lastSyncAt: string | null;
  lastSyncError: string | null;
}

/** Values the admin pastes into the LMS. */
export function ToolDetails({ platform, urls }: { platform: LmsPlatform; urls: { login: string; launch: string; jwks: string; canvasConfig: string; domain: string } }) {
  const tr = useTr();
  const rows = [
    { label: platform === "moodle" ? "Tool URL" : "Target link URI", value: urls.launch },
    { label: platform === "moodle" ? "Initiate login URL" : "OpenID Connect initiation URL", value: urls.login },
    { label: "Redirection URI(s)", value: urls.launch },
    { label: platform === "moodle" ? "Public keyset" : "Public JWK URL", value: urls.jwks },
    { label: "Domain", value: urls.domain },
    ...(platform === "canvas" ? [{ label: "Configuration URL (Canvas developer key → Enter URL)", value: urls.canvasConfig }] : []),
  ];
  return (
    <dl className="divide-y divide-slate-100 rounded-lg border border-slate-200">
      {rows.map((r) => (
        <div key={r.label} className="flex items-center gap-3 px-3 py-2">
          <dt className="w-48 shrink-0 text-xs font-medium text-slate-500">{tr(r.label)}</dt>
          <dd className="min-w-0 flex-1 truncate font-mono text-xs text-slate-800">{r.value}</dd>
          <CopyButton value={r.value} />
        </div>
      ))}
    </dl>
  );
}

export function IntegrationSettingsForm({ integration }: { integration: IntegrationView }) {
  const tr = useTr();
  const router = useRouter();
  const [state, action] = useActionState<ActionState, FormData>(updateIntegrationAction, null);
  const [values, setValues] = useState({
    issuer: integration.issuer, authLoginUrl: integration.authLoginUrl, authTokenUrl: integration.authTokenUrl, jwksUrl: integration.jwksUrl, apiBaseUrl: integration.apiBaseUrl ?? "",
  });
  const [site, setSite] = useState(integration.platform === "moodle" ? integration.issuer : integration.apiBaseUrl ?? "");
  const [test, setTest] = useState<ActionState>(null);
  const [testing, startTest] = useTransition();
  const [deleting, startDelete] = useTransition();
  const apiCapable = API_PLATFORMS.includes(integration.platform);
  const set = (k: keyof typeof values) => (e: React.ChangeEvent<HTMLInputElement>) => setValues((v) => ({ ...v, [k]: e.target.value }));
  useEffect(() => { if (state?.ok) router.refresh(); }, [state, router]);

  const fill = () => {
    const d = platformDefaults(integration.platform, site);
    if (d) setValues((v) => ({ ...v, issuer: d.issuer, authLoginUrl: d.authLoginUrl, authTokenUrl: d.authTokenUrl, jwksUrl: d.jwksUrl, apiBaseUrl: d.apiBaseUrl ?? v.apiBaseUrl }));
  };
  const remove = async () => {
    if (!(await confirmDialog({
      title: tr("Remove {0}?", integration.name),
      message: tr("Launches from this LMS stop working and its course mappings are deleted. Certificates already issued stay valid."),
      confirmLabel: tr("Remove"), danger: true,
    }))) return;
    startDelete(async () => { setTest(await deleteIntegrationAction(integration.id)); });
  };

  return (
    <form action={action} className="space-y-6">
      <input type="hidden" name="id" value={integration.id} />
      <div className="card card-body space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="card-title">{tr("Values from your LMS")}</h2>
            <p className="text-sm text-slate-500">{tr("Copy them from the tool registration in your LMS after you added AIVEERA there.")}</p>
          </div>
          <label className="flex items-center gap-2 text-sm text-slate-700"><input type="checkbox" name="active" defaultChecked={integration.active} className="rounded border-slate-300" /> {tr("Connection on")}</label>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <label className="label">{tr("Name")}</label>
            <input name="name" className="input" defaultValue={integration.name} required minLength={2} maxLength={80} />
          </div>
          {integration.platform !== "lti" && (
            <div className="sm:col-span-2">
              <label className="label">{integration.platform === "moodle" ? tr("Moodle site address") : tr("Canvas address (your school's Canvas URL)")}</label>
              <div className="flex gap-2">
                <input className="input" value={site} onChange={(e) => setSite(e.target.value)} placeholder={integration.platform === "moodle" ? "https://moodle.example.edu" : "https://school.instructure.com"} />
                <button type="button" className="btn-secondary shrink-0" onClick={fill}>{tr("Fill in the URLs")}</button>
              </div>
              <p className="hint">{integration.platform === "moodle" ? tr("Fills in the platform ID and the Moodle LTI endpoints below.") : tr("Fills in the Canvas cloud endpoints below. Self-hosted Canvas uses its own address instead.")}</p>
            </div>
          )}
          <div>
            <label className="label">{tr("Platform ID (issuer)")}</label>
            <input name="issuer" className="input" value={values.issuer} onChange={set("issuer")} placeholder="https://…" />
          </div>
          <div>
            <label className="label">{tr("Client ID")}</label>
            <input name="clientId" className="input" defaultValue={integration.clientId} />
          </div>
          <div className="sm:col-span-2">
            <label className="label">{tr("Deployment IDs")}</label>
            <input name="deploymentIds" className="input" defaultValue={integration.deploymentIds.join(", ")} placeholder={tr("Leave empty to accept every deployment of this client ID")} />
            <p className="hint">{tr("Separate several with commas.")}</p>
          </div>
          <div className="sm:col-span-2">
            <label className="label">{tr("Authentication request URL")}</label>
            <input name="authLoginUrl" className="input" value={values.authLoginUrl} onChange={set("authLoginUrl")} placeholder="https://…" />
          </div>
          <div>
            <label className="label">{tr("Access token URL")}</label>
            <input name="authTokenUrl" className="input" value={values.authTokenUrl} onChange={set("authTokenUrl")} placeholder="https://…" />
          </div>
          <div>
            <label className="label">{tr("Public keyset URL")}</label>
            <input name="jwksUrl" className="input" value={values.jwksUrl} onChange={set("jwksUrl")} placeholder="https://…" />
          </div>
        </div>
      </div>

      {apiCapable && (
        <div className="card card-body space-y-4">
          <div>
            <h2 className="card-title">{tr("Automatic completion check")}</h2>
            <p className="text-sm text-slate-500">
              {integration.platform === "moodle"
                ? tr("With a Moodle web-service token, AIVEERA confirms completion and reads the course grade, and every 15 minutes issues certificates to learners who completed a course without opening the link.")
                : tr("With a Canvas access token, AIVEERA confirms completion and reads the course grade, and every 15 minutes issues certificates to learners who completed a course without opening the link.")}
            </p>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="label">{tr("LMS address for the API")}</label>
              <input name="apiBaseUrl" className="input" value={values.apiBaseUrl} onChange={set("apiBaseUrl")} placeholder={integration.platform === "moodle" ? "https://moodle.example.edu" : "https://school.instructure.com"} />
            </div>
            <div>
              <label className="label">{integration.platform === "moodle" ? tr("Web-service token") : tr("Access token")}</label>
              <input name="apiToken" type="password" autoComplete="off" className="input" placeholder={integration.hasToken ? `•••• ${integration.apiTokenHint ?? ""}` : tr("Paste the token")} />
              {integration.hasToken && <label className="mt-1 flex items-center gap-2 text-xs text-slate-600"><input type="checkbox" name="removeToken" className="rounded border-slate-300" /> {tr("Remove the saved token")}</label>}
            </div>
          </div>
          <label className="flex items-start gap-2 text-sm text-slate-700">
            <input type="checkbox" name="syncEnabled" defaultChecked={integration.syncEnabled} className="mt-0.5 rounded border-slate-300" />
            <span>{tr("Issue certificates automatically for completed courses (checked every 15 minutes)")}</span>
          </label>
          {integration.lastSyncAt && <p className="text-xs text-slate-500">{tr("Last check: {0}", formatDateTime(integration.lastSyncAt))}</p>}
          {integration.lastSyncError && <p className="text-xs text-red-600">{integration.lastSyncError}</p>}
        </div>
      )}

      <FormMessage state={state} />
      {test && <FormMessage state={test} />}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button type="button" className="btn-ghost btn-sm text-red-600 hover:bg-red-50" onClick={remove} disabled={deleting}><Trash2 className="h-4 w-4" />{" "}{tr("Remove connection")}</button>
        <div className="flex gap-2">
          <button type="button" className="btn-secondary" disabled={testing} onClick={() => startTest(async () => setTest(await testIntegrationAction(integration.id)))}>
            <Plug className="h-4 w-4" />{" "}{testing ? tr("Testing…") : tr("Test connection")}
          </button>
          <SubmitButton>{tr("Save connection")}</SubmitButton>
        </div>
      </div>
    </form>
  );
}

export interface CourseView {
  id: string;
  title: string;
  lmsCourseId: string | null;
  contextId: string | null;
  templateId: string | null;
  templateName: string | null;
  certificateTitle: string | null;
  minGrade: number | null;
  sendEmail: boolean;
  active: boolean;
  lastLaunchAt: string | null;
  issued: number;
  failed: number;
}

function CourseForm({ integrationId, course, templates, needsCourseId, onDone }: {
  integrationId: string; course: CourseView | null; templates: { id: string; name: string }[]; needsCourseId: boolean; onDone: () => void;
}) {
  const tr = useTr();
  const [state, action] = useActionState<ActionState, FormData>(saveCourseAction, null);
  useEffect(() => { if (state?.ok) onDone(); }, [state, onDone]);
  return (
    <form action={action} className="space-y-4">
      <input type="hidden" name="integrationId" value={integrationId} />
      <input type="hidden" name="id" value={course?.id ?? ""} />
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="sm:col-span-2">
          <label className="label">{tr("Course name")}</label>
          <input name="title" className="input" defaultValue={course?.title ?? ""} required minLength={2} maxLength={160} />
        </div>
        <div>
          <label className="label">{tr("Course ID in the LMS")}</label>
          <input name="lmsCourseId" className="input" defaultValue={course?.lmsCourseId ?? ""} required={!course?.contextId} placeholder={tr("e.g. 42")} />
          <p className="hint">{needsCourseId ? tr("Needed for the automatic completion check. It is the number in the course's address.") : tr("Optional. Used by the automatic completion check.")}</p>
        </div>
        <div>
          <label className="label">{tr("Certificate template")}</label>
          <select name="templateId" className="input" defaultValue={course?.templateId ?? ""}>
            <option value="">{tr("Not mapped (nothing is issued)")}</option>
            {templates.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
        </div>
        <div>
          <label className="label">{tr("Certificate title")}</label>
          <input name="certificateTitle" className="input" defaultValue={course?.certificateTitle ?? ""} placeholder={tr("Same as the course name")} maxLength={160} />
        </div>
        <div>
          <label className="label">{tr("Minimum grade (%)")}</label>
          <input name="minGrade" className="input" type="number" min={0} max={100} step="0.01" defaultValue={course?.minGrade ?? ""} placeholder={tr("None")} />
          <p className="hint">{tr("Needs API access: the grade is read from the LMS.")}</p>
        </div>
      </div>
      <div className="flex flex-wrap gap-x-6 gap-y-2">
        <label className="flex items-center gap-2 text-sm text-slate-700"><input type="checkbox" name="sendEmail" defaultChecked={course?.sendEmail ?? true} className="rounded border-slate-300" /> {tr("Email the certificate to the learner")}</label>
        <label className="flex items-center gap-2 text-sm text-slate-700"><input type="checkbox" name="active" defaultChecked={course?.active ?? true} className="rounded border-slate-300" /> {tr("Issue certificates for this course")}</label>
      </div>
      <FormMessage state={state} />
      <div className="flex justify-end"><SubmitButton>{tr("Save course")}</SubmitButton></div>
    </form>
  );
}

export function CoursesManager({ integrationId, courses, templates, apiReady }: { integrationId: string; courses: CourseView[]; templates: { id: string; name: string }[]; apiReady: boolean }) {
  const tr = useTr();
  const router = useRouter();
  const [editing, setEditing] = useState<CourseView | "new" | null>(null);
  const [message, setMessage] = useState<ActionState>(null);
  const [, start] = useTransition();
  const done = () => { setEditing(null); router.refresh(); };
  const remove = async (c: CourseView) => {
    if (!(await confirmDialog({ title: tr("Remove {0}?", c.title), message: tr("No more certificates are issued for it. A launch from the course adds it again, unmapped."), confirmLabel: tr("Remove"), danger: true }))) return;
    start(async () => { setMessage(await deleteCourseAction(integrationId, c.id)); router.refresh(); });
  };
  return (
    <div className="card overflow-hidden">
      <div className="card-header flex items-center justify-between gap-3">
        <div>
          <h2 className="card-title">{tr("Courses")}</h2>
          <p className="text-sm text-slate-500">{tr("Courses appear here the first time someone opens the tool link in them. You can also add one by its LMS course ID.")}</p>
        </div>
        <button type="button" className="btn-secondary btn-sm" onClick={() => setEditing("new")}><Plus className="h-4 w-4" />{" "}{tr("Add course")}</button>
      </div>
      {message && <div className="px-5 pt-4"><FormMessage state={message} /></div>}
      {courses.length ? (
        <table className="table">
          <thead><tr><th>{tr("Course")}</th><th>{tr("Certificate template")}</th><th>{tr("Rule")}</th><th>{tr("Issued")}</th><th /></tr></thead>
          <tbody>
            {courses.map((c) => (
              <tr key={c.id} className={c.active ? undefined : "opacity-60"}>
                <td>
                  <p className="font-medium text-slate-900">{c.title}</p>
                  <p className="text-xs text-slate-500">{c.lmsCourseId ? tr("Course ID {0}", c.lmsCourseId) : tr("No course ID: launches only")}</p>
                </td>
                <td className="text-sm">{c.templateName ?? <span className="font-medium text-amber-700">{tr("Not mapped")}</span>}</td>
                <td className="text-xs text-slate-600">
                  {c.minGrade != null ? tr("Completed with at least {0}%", c.minGrade) : tr("Completed")}
                  {c.minGrade != null && !apiReady && <p className="text-amber-700">{tr("Needs API access to read grades")}</p>}
                </td>
                <td className="text-sm">{c.issued}{c.failed > 0 && <span className="ml-1 text-xs text-red-600">({tr("{0} failed", c.failed)})</span>}</td>
                <td className="whitespace-nowrap text-right">
                  <button type="button" className="rounded-md p-1.5 text-slate-500 hover:bg-slate-100" title={tr("Edit")} onClick={() => setEditing(c)}><Pencil className="h-4 w-4" /></button>
                  <button type="button" className="rounded-md p-1.5 text-slate-500 hover:bg-red-50 hover:text-red-600" title={tr("Remove")} onClick={() => remove(c)}><Trash2 className="h-4 w-4" /></button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : <p className="px-5 py-6 text-sm text-slate-500">{tr("No courses yet.")}</p>}
      <Modal open={editing !== null} onClose={() => setEditing(null)} title={editing === "new" ? tr("Add course") : tr("Edit course")} wide>
        {editing !== null && (
          <CourseForm integrationId={integrationId} course={editing === "new" ? null : editing} templates={templates} needsCourseId={apiReady} onDone={done} />
        )}
      </Modal>
    </div>
  );
}

export interface LogRow {
  id: string;
  when: string;
  learner: string;
  email: string | null;
  course: string;
  source: "launch" | "sync";
  status: "issued" | "failed";
  grade: string | null;
  certificateNumber: string | null;
  certificateId: string | null;
  error: string | null;
  attempts: number;
}

export function ActivityLog({ integrationId, rows }: { integrationId: string; rows: LogRow[] }) {
  const tr = useTr();
  const router = useRouter();
  const [message, setMessage] = useState<ActionState>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [, start] = useTransition();
  const [filter, setFilter] = useState<"all" | "failed">("all");
  const shown = filter === "failed" ? rows.filter((r) => r.status === "failed") : rows;
  const retry = (id: string) => {
    setBusy(id);
    start(async () => {
      setMessage(await retryIssuanceAction(integrationId, id));
      setBusy(null);
      router.refresh();
    });
  };
  return (
    <div className="card overflow-hidden">
      <div className="card-header flex items-center justify-between gap-3">
        <div>
          <h2 className="card-title">{tr("Activity")}</h2>
          <p className="text-sm text-slate-500">{tr("Certificates this connection issued, and the ones it could not issue with the reason.")}</p>
        </div>
        <select className="input w-auto" value={filter} onChange={(e) => setFilter(e.target.value as "all" | "failed")}>
          <option value="all">{tr("All")}</option>
          <option value="failed">{tr("Failed only")}</option>
        </select>
      </div>
      {message && <div className="px-5 pt-4"><FormMessage state={message} /></div>}
      {shown.length ? (
        <table className="table">
          <thead><tr><th>{tr("When")}</th><th>{tr("Learner")}</th><th>{tr("Course")}</th><th>{tr("Result")}</th><th /></tr></thead>
          <tbody>
            {shown.map((r) => (
              <tr key={r.id}>
                <td className="whitespace-nowrap text-xs text-slate-500">{formatDateTime(r.when)}<p>{r.source === "sync" ? tr("Automatic check") : tr("Link opened")}</p></td>
                <td><p className="text-sm font-medium text-slate-900">{r.learner}</p>{r.email && <p className="text-xs text-slate-500">{r.email}</p>}</td>
                <td className="text-sm">{r.course}{r.grade && <p className="text-xs text-slate-500">{tr("Grade {0}", r.grade)}</p>}</td>
                <td className="text-sm">
                  {r.status === "issued" ? (
                    r.certificateId ? <a href={`/app/certificates/${r.certificateId}`} className="font-medium text-brand-700 hover:underline">{r.certificateNumber ?? tr("Certificate")}</a> : tr("Issued")
                  ) : (
                    <p className="text-red-700">{tr.message(r.error ?? "Failed")}{r.attempts > 1 && <span className="text-xs text-slate-500"> · {tr("{0} attempts", r.attempts)}</span>}</p>
                  )}
                </td>
                <td className="text-right">
                  {r.status === "failed" && (
                    <button type="button" className="btn-secondary btn-sm" disabled={busy === r.id} onClick={() => retry(r.id)}><RotateCcw className="h-3.5 w-3.5" />{" "}{tr("Retry")}</button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : <p className="px-5 py-6 text-sm text-slate-500">{filter === "failed" ? tr("Nothing failed.") : tr("Nothing issued yet.")}</p>}
    </div>
  );
}
