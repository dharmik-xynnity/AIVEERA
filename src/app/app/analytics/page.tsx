import { getTr } from "@/lib/i18n/server";
import Link from "next/link";
import { verificationStats } from "@/lib/db/logs";
import { Lock } from "lucide-react";
import { AnalyticsView } from "@/components/AnalyticsView";
import { EmptyState, PageHeader } from "@/components/ui";
import { requireOrgSession } from "@/lib/auth/session";
import { getDb } from "@/lib/db/store";
import { hasFeature } from "@/lib/services/plans";
import { AskDataPanel } from "@/components/ai/AiPanels";
import { agentAvailable } from "@/lib/ai/agents";

export async function generateMetadata() {
  return { title: (await getTr())("Verification analytics") };
}

export default async function AnalyticsPage({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const tr = await getTr();
  const sp = await searchParams;
  const { org } = await requireOrgSession("reports.view");
  const db = await getDb();
  const days = [7, 30, 90, 365].includes(Number(sp.days)) ? Number(sp.days) : 30;
  const since = new Date(Date.now() - days * 86400000);
  const stats = await verificationStats(org.id, since);
  return (
    <div>
      <PageHeader title={tr("Verification analytics")} description={tr("Who is checking your certificates, how, and when.")} />
      {hasFeature(db, org, "analytics") && agentAvailable(db, "data-analyst") && <AskDataPanel />}
      {hasFeature(db, org, "analytics") ? (
        <AnalyticsView stats={stats} certificates={db.certificates.filter((c) => c.organizationId === org.id)} days={days} basePath="/app/analytics" advanced={hasFeature(db, org, "advanced_analytics")} countryNames={Object.fromEntries(db.countries.map((c) => [c.code, c.name]))} />
      ) : (
        <div className="card">
          <EmptyState icon={Lock} title={tr("Analytics are available on Professional and above")} description={tr("Your certificates have been verified {0} times. Upgrade to see trends, sources and top certificates.", stats.allTime)} action={<Link href="/app/settings/billing" className="btn-primary">{tr("Upgrade plan")}</Link>} />
        </div>
      )}
    </div>
  );
}
