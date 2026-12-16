import { getTr } from "@/lib/i18n/server";
import { PageHeader } from "@/components/ui";
import { requireOrgSession } from "@/lib/auth/session";
import { getDb } from "@/lib/db/store";
import { approvalPolicy, approversFor } from "@/lib/services/approvals";
import { ApprovalSettingsForm } from "../SettingsForms";
import { SettingsTabs } from "../SettingsTabs";

export async function generateMetadata() {
  return { title: (await getTr())("Approvals") };
}

export default async function ApprovalSettingsPage() {
  const tr = await getTr();
  const { org } = await requireOrgSession("org.manage");
  const db = await getDb();
  const templates = db.templates
    .filter((t) => t.organizationId === org.id && t.status === "active")
    .map((t) => ({ id: t.id, name: t.name }))
    .sort((a, b) => a.name.localeCompare(b.name));
  return (
    <div>
      <PageHeader title={tr("Settings")} description={tr("Require a second person to approve certificates before they are issued.")} />
      <SettingsTabs active="approvals" />
      <ApprovalSettingsForm policy={approvalPolicy(org)} templates={templates} approvers={approversFor(db, org.id, null).length} />
    </div>
  );
}
