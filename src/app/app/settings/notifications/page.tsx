import { getTr } from "@/lib/i18n/server";
import { PageHeader } from "@/components/ui";
import { requireOrgSession } from "@/lib/auth/session";
import { getDb } from "@/lib/db/store";
import { hasFeature } from "@/lib/services/plans";
import { NotificationsForm } from "../SettingsForms";
import { SettingsTabs } from "../SettingsTabs";

export async function generateMetadata() {
  return { title: (await getTr())("Notifications") };
}

export default async function NotificationsPage() {
  const tr = await getTr();
  const { org } = await requireOrgSession("org.manage");
  return (
    <div>
      <PageHeader title={tr("Settings")} description={tr("Control which emails AIVEERA sends to your recipients.")} />
      <SettingsTabs active="notifications" />
      <NotificationsForm org={org} emailEnabled={hasFeature(await getDb(), org, "email_delivery")} />
    </div>
  );
}
