import { getTr } from "@/lib/i18n/server";
import { PageHeader } from "@/components/ui";
import { requireOrgSession } from "@/lib/auth/session";
import { syncStripeAccount } from "@/lib/services/billing";
import { transactionsOf } from "@/lib/services/ledger";
import { TransactionFilters, TransactionsTable } from "@/components/billing/TransactionsTable";
import { SettingsTabs } from "../SettingsTabs";

export async function generateMetadata() {
  return { title: (await getTr())("Transactions") };
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;

export default async function TransactionsPage({ searchParams }: { searchParams: Promise<{ from?: string; to?: string; kind?: string }> }) {
  const tr = await getTr();
  const { org } = await requireOrgSession("billing.manage");
  const q = await searchParams;
  const from = DATE.test(q.from ?? "") ? q.from : undefined;
  const to = DATE.test(q.to ?? "") ? q.to : undefined;
  const kind = ["plan", "credits", "refund"].includes(q.kind ?? "") ? q.kind : undefined;
  await syncStripeAccount(org.id);
  const rows = await transactionsOf(org.id, { from, to, kind });
  return (
    <div>
      <PageHeader title={tr("Settings")} description={tr("Subscription, usage and limits.")} />
      <SettingsTabs active="transactions" />
      <div className="card">
        <div className="card-header">
          <div>
            <h2 className="card-title">{tr("Transactions")}</h2>
            <p className="text-xs text-slate-500">{tr("Every payment and refund, with its invoice or credit note to download.")}</p>
          </div>
        </div>
        <TransactionFilters base="/app/settings/transactions" from={from} to={to} kind={kind} />
        <TransactionsTable rows={rows} />
      </div>
    </div>
  );
}
