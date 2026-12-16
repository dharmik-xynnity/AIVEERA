import Link from "next/link";
import { ChevronRight, GraduationCap } from "lucide-react";
import { getTr } from "@/lib/i18n/server";
import { Alert, Badge, EmptyState, PageHeader } from "@/components/ui";
import { requireOrgSession } from "@/lib/auth/session";
import { getDb } from "@/lib/db/store";
import { hasFeature } from "@/lib/services/plans";
import { integrationCourses, integrationIssuances, LMS_FEATURE, orgIntegrations } from "@/lib/services/lms";
import { PLATFORM_LABELS } from "@/lib/lms/platforms";
import { timeAgo } from "@/lib/utils";
import { SettingsTabs } from "../SettingsTabs";
import { CreateIntegrationForm } from "./IntegrationForms";

export async function generateMetadata() {
  return { title: (await getTr())("Integrations") };
}

/** LMS connections (AV-79): Moodle, Canvas and other LTI 1.3 platforms. */
export default async function IntegrationsPage() {
  const tr = await getTr();
  const { org } = await requireOrgSession("org.manage");
  const db = await getDb();
  const enabled = hasFeature(db, org, LMS_FEATURE);
  const integrations = orgIntegrations(db, org.id).map((i) => {
    const courses = integrationCourses(db, i.id);
    const log = integrationIssuances(db, i.id);
    return {
      ...i, courses: courses.length, unmapped: courses.filter((c) => !c.templateId).length,
      issued: log.filter((r) => r.status === "issued").length, failed: log.filter((r) => r.status === "failed").length,
      configured: Boolean(i.issuer && i.clientId && i.jwksUrl && i.authLoginUrl),
    };
  });
  return (
    <div>
      <PageHeader title={tr("Settings")} description={tr("Connect your LMS so learners who complete a course receive their certificate automatically.")} />
      <SettingsTabs active="integrations" />
      {!enabled && (
        <Alert tone="amber" className="mb-6" title={tr("LMS integration is a Business feature")}>
          {tr("{0} to connect Moodle, Canvas or another LTI 1.3 platform.", <Link href="/app/settings/billing" className="underline">{tr("Upgrade your plan")}</Link>)}
        </Alert>
      )}
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="card overflow-hidden">
          <div className="card-header"><h2 className="card-title">{tr("LMS connections")}</h2></div>
          {integrations.length ? (
            <ul className="divide-y divide-slate-100">
              {integrations.map((i) => (
                <li key={i.id}>
                  <Link href={`/app/settings/integrations/${i.id}`} className="flex items-center gap-4 px-5 py-4 hover:bg-slate-50">
                    <GraduationCap className="h-5 w-5 shrink-0 text-slate-400" />
                    <div className="min-w-0 flex-1">
                      <p className="flex flex-wrap items-center gap-2 font-medium text-slate-900">
                        {i.name}
                        <Badge tone="slate">{PLATFORM_LABELS[i.platform]}</Badge>
                        {!i.active ? <Badge tone="slate">Off</Badge> : !i.configured ? <Badge tone="amber">Setup needed</Badge> : <Badge tone="green" dot>Connected</Badge>}
                        {i.syncEnabled && <Badge tone="blue">Automatic check</Badge>}
                      </p>
                      <p className="mt-0.5 text-xs text-slate-500">
                        {tr("{0} courses ({1} not mapped) · {2} issued · {3} failed", i.courses, i.unmapped, i.issued, i.failed)}
                        {i.lastSyncAt && <> · {tr("checked {0}", tr.message(timeAgo(i.lastSyncAt)))}</>}
                      </p>
                      {i.lastSyncError && <p className="mt-0.5 text-xs text-red-600">{i.lastSyncError}</p>}
                    </div>
                    <ChevronRight className="h-4 w-4 text-slate-300" />
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <EmptyState icon={GraduationCap} title={tr("No LMS connected yet")} description={tr("Add a connection, register AIVEERA as an LTI 1.3 tool in your LMS and map your courses to certificate templates.")} />
          )}
        </div>
        <CreateIntegrationForm enabled={enabled} />
      </div>
    </div>
  );
}
