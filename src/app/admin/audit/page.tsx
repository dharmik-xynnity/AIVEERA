import { getTr } from "@/lib/i18n/server";
import { AuditLogView } from "@/components/audit/AuditLogView";
import { PageHeader } from "@/components/ui";
import { requireSuperAdmin } from "@/lib/auth/session";
import { getDb } from "@/lib/db/store";
import { agentAvailable } from "@/lib/ai/agents";

export async function generateMetadata() {
  return { title: (await getTr())("Audit logs") };
}

export default async function AdminAudit({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const tr = await getTr();
  const sp = await searchParams;
  await requireSuperAdmin();
  const db = await getDb();
  return (
    <div>
      <PageHeader title={tr("Audit logs")} description={tr("Platform-wide, append-only record of critical actions with field-level before / after comparison.")} />
      <AuditLogView logScope={null} sp={sp} basePath="/admin/audit" scope="admin" orgNames={new Map(db.organizations.map((o) => [o.id, o.name]))} ai={agentAvailable(db, "audit-explainer")} />
    </div>
  );
}
