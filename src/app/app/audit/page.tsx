import { getTr } from "@/lib/i18n/server";
import { AuditLogView } from "@/components/audit/AuditLogView";
import { PageHeader } from "@/components/ui";
import { requireOrgSession } from "@/lib/auth/session";
import { getDb } from "@/lib/db/store";
import { agentAvailable } from "@/lib/ai/agents";

export async function generateMetadata() {
  return { title: (await getTr())("Audit log") };
}

export default async function AuditPage({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const tr = await getTr();
  const sp = await searchParams;
  const { org } = await requireOrgSession("reports.view");
  const db = await getDb();
  return (
    <div>
      <PageHeader
        title={tr("Audit log")}
        description={tr("Tamper-evident, append-only record of every critical action — open any event to compare its before and after values field by field.")}
      />
      <AuditLogView logScope={org.id} sp={sp} basePath="/app/audit" scope="org" ai={agentAvailable(db, "audit-explainer")} />
    </div>
  );
}
