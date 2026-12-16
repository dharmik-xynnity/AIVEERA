import { getTr } from "@/lib/i18n/server";
import { PageHeader } from "@/components/ui";
import { requireOrgSession } from "@/lib/auth/session";
import { OrgProfileForm } from "./SettingsForms";
import { getDb } from "@/lib/db/store";
import { countryOptions } from "@/lib/services/countries";
import { SettingsTabs } from "./SettingsTabs";

export async function generateMetadata() {
  return { title: (await getTr())("Organization settings") };
}

export default async function SettingsPage() {
  const tr = await getTr();
  const { org } = await requireOrgSession("org.manage");
  return (
    <div>
      <PageHeader title={tr("Settings")} description={tr("Your organization profile appears on certificates and the public verification page.")} />
      <SettingsTabs active="profile" />
      <OrgProfileForm org={org} countries={countryOptions(await getDb(), org.country)} />
      <div className="card mt-6 card-body flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-sm font-semibold text-slate-900">{tr("Export your data")}</p>
          <p className="text-xs text-slate-500">{tr("Download everything stored for your organization — profile, team, templates, recipients, certificates and logs — as a JSON file.")}</p>
        </div>
        <a href="/api/org/export" className="btn-secondary btn-sm">{tr("Download export")}</a>
      </div>
    </div>
  );
}
