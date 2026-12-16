import { getTr } from "@/lib/i18n/server";
import { PageHeader } from "@/components/ui";
import { requireOrgSession } from "@/lib/auth/session";
import { getDb } from "@/lib/db/store";
import { orgSignatories, pendingFor, signatureSlots } from "@/lib/services/signatures";
import { SettingsTabs } from "../SettingsTabs";
import { SignatoriesManager } from "./SignatoriesManager";

export async function generateMetadata() {
  return { title: (await getTr())("Signatories") };
}

/** People who sign the organization's certificates (AV-77). */
export default async function SignatoriesPage() {
  const tr = await getTr();
  const { org } = await requireOrgSession("org.manage");
  const db = await getDb();
  const members = db.memberships
    .filter((m) => m.organizationId === org.id && m.status === "active")
    .map((m) => db.users.find((u) => u.id === m.userId))
    .filter((u): u is NonNullable<typeof u> => Boolean(u && u.status === "active"))
    .map((u) => ({ id: u.id, name: u.name, email: u.email }))
    .sort((a, b) => a.name.localeCompare(b.name));
  const templates = db.templates.filter((t) => t.organizationId === org.id && t.status === "active");
  const signatories = orgSignatories(db, org.id).map((s) => ({
    id: s.id, name: s.name, designation: s.designation, email: s.email, userId: s.userId, signatureImage: s.signatureImage, active: s.active,
    templates: templates.filter((t) => signatureSlots(t.design).has(s.id)).map((t) => t.name),
    waiting: pendingFor(db, s).length,
  }));
  return (
    <div>
      <PageHeader title={tr("Settings")} description={tr("The people who sign your certificates. Put them in signature slots of your templates in the Studio.")} />
      <SettingsTabs active="signatories" />
      <SignatoriesManager signatories={signatories} members={members} />
    </div>
  );
}
