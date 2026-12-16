import Link from "next/link";
import { notFound } from "next/navigation";
import { BookOpen } from "lucide-react";
import { getTr } from "@/lib/i18n/server";
import { Alert, Badge, PageHeader } from "@/components/ui";
import { requireOrgSession } from "@/lib/auth/session";
import { getDb } from "@/lib/db/store";
import { hasFeature } from "@/lib/services/plans";
import { integrationCourses, integrationIssuances, LMS_FEATURE } from "@/lib/services/lms";
import { toolUrls } from "@/lib/lms/lti";
import { API_PLATFORMS, PLATFORM_LABELS } from "@/lib/lms/platforms";
import { SettingsTabs } from "../../SettingsTabs";
import { ActivityLog, CoursesManager, IntegrationSettingsForm, ToolDetails, type CourseView, type LogRow } from "../IntegrationForms";

export async function generateMetadata() {
  return { title: (await getTr())("Integrations") };
}

const LOG_ROWS = 200;

/** One LMS connection (AV-79): what to register in the LMS, the platform values, API access, courses and activity. */
export default async function IntegrationPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const tr = await getTr();
  const { org } = await requireOrgSession("org.manage");
  const db = await getDb();
  const integration = (db.lmsIntegrations ?? []).find((i) => i.id === id && i.organizationId === org.id);
  if (!integration) notFound();
  const enabled = hasFeature(db, org, LMS_FEATURE);
  const log = integrationIssuances(db, integration.id);
  const templates = db.templates.filter((t) => t.organizationId === org.id && t.status === "active").map((t) => ({ id: t.id, name: t.name })).sort((a, b) => a.name.localeCompare(b.name));
  const courses: CourseView[] = integrationCourses(db, integration.id).map((c) => ({
    id: c.id, title: c.title, lmsCourseId: c.lmsCourseId, contextId: c.contextId, templateId: c.templateId,
    templateName: c.templateId ? db.templates.find((t) => t.id === c.templateId)?.name ?? null : null,
    certificateTitle: c.certificateTitle, minGrade: c.minGrade, sendEmail: c.sendEmail, active: c.active, lastLaunchAt: c.lastLaunchAt,
    issued: log.filter((r) => r.courseId === c.id && r.status === "issued").length, failed: log.filter((r) => r.courseId === c.id && r.status === "failed").length,
  }));
  const courseTitle = new Map(courses.map((c) => [c.id, c.title]));
  const rows: LogRow[] = log.slice(0, LOG_ROWS).map((r) => {
    const cert = r.certificateId ? db.certificates.find((c) => c.id === r.certificateId) : undefined;
    return {
      id: r.id, when: r.updatedAt, learner: r.recipientName, email: r.recipientEmail, course: courseTitle.get(r.courseId) ?? "—", source: r.source, status: r.status,
      grade: r.grade, certificateNumber: cert?.certificateNumber ?? null, certificateId: cert?.id ?? null, error: r.error, attempts: r.attempts,
    };
  });
  const apiReady = Boolean(API_PLATFORMS.includes(integration.platform) && integration.apiBaseUrl && integration.apiToken);
  const configured = Boolean(integration.issuer && integration.clientId && integration.jwksUrl && integration.authLoginUrl);
  const guide = integration.platform === "lti" ? null : `/docs/lms/${integration.platform}`;

  return (
    <div>
      <PageHeader title={tr("Settings")} description={tr("Connect your LMS so learners who complete a course receive their certificate automatically.")} />
      <SettingsTabs active="integrations" />
      <PageHeader
        breadcrumb={[{ label: "Integrations", href: "/app/settings/integrations" }, { label: integration.name }]}
        title={integration.name}
        meta={<>
          <Badge tone="slate">{PLATFORM_LABELS[integration.platform]}</Badge>
          {!integration.active ? <Badge tone="slate">Off</Badge> : !configured ? <Badge tone="amber">Setup needed</Badge> : <Badge tone="green" dot>Connected</Badge>}
          {integration.syncEnabled && <Badge tone="blue">Automatic check</Badge>}
        </>}
        actions={guide && <Link href={guide} className="btn-secondary btn-sm" target="_blank"><BookOpen className="h-4 w-4" />{" "}{tr("Setup guide")}</Link>}
      />
      {!enabled && (
        <Alert tone="amber" className="mb-6" title={tr("LMS integration is a Business feature")}>
          {tr("Your plan no longer includes it, so launches and automatic checks issue nothing. {0} to turn it back on.", <Link href="/app/settings/billing" className="underline">{tr("Upgrade your plan")}</Link>)}
        </Alert>
      )}
      <div className="space-y-6">
        <section className="card card-body space-y-3">
          <div>
            <h2 className="card-title">{tr("Register AIVEERA in your LMS")}</h2>
            <p className="text-sm text-slate-500">
              {integration.platform === "moodle" && tr("Moodle: Site administration → Plugins → Activity modules → External tool → Manage tools → configure a tool manually. LTI version 1.3, public key type “Keyset URL”, share the launcher's name and email “Always”.")}
              {integration.platform === "canvas" && tr("Canvas: Admin → Developer Keys → + LTI Key, method “Enter URL” with the configuration URL below. Turn the key on, then install the app in your account or course with its client ID.")}
              {integration.platform === "lti" && tr("Register an LTI 1.3 tool with these values. The tool needs the user's name and email (privacy: public).")}
            </p>
          </div>
          <ToolDetails platform={integration.platform} urls={toolUrls(integration.id)} />
          <p className="text-xs text-slate-500">{tr("In each course, add the tool as an activity or module item named for example “Get your certificate” and make it available only once the course is completed.")}</p>
        </section>
        <IntegrationSettingsForm integration={{
          id: integration.id, name: integration.name, platform: integration.platform, issuer: integration.issuer, clientId: integration.clientId,
          deploymentIds: integration.deploymentIds, authLoginUrl: integration.authLoginUrl, authTokenUrl: integration.authTokenUrl, jwksUrl: integration.jwksUrl,
          apiBaseUrl: integration.apiBaseUrl, hasToken: Boolean(integration.apiToken), apiTokenHint: integration.apiTokenHint, syncEnabled: integration.syncEnabled,
          active: integration.active, lastSyncAt: integration.lastSyncAt, lastSyncError: integration.lastSyncError,
        }} />
        {courses.some((c) => !c.templateId) && <Alert tone="amber">{tr("Some courses are not mapped to a certificate template yet. Their learners get nothing until you choose one.")}</Alert>}
        {!apiReady && API_PLATFORMS.includes(integration.platform) && courses.length > 0 && (
          <Alert tone="blue">{tr("Without an API token, learners must open the tool link in the course to receive their certificate, and minimum grades cannot be checked.")}</Alert>
        )}
        <CoursesManager integrationId={integration.id} courses={courses} templates={templates} apiReady={apiReady} />
        <ActivityLog integrationId={integration.id} rows={rows} />
      </div>
    </div>
  );
}
