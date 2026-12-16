import { getTr } from "@/lib/i18n/server";
import { PageHeader, StatCard } from "@/components/ui";
import { requireSuperAdmin } from "@/lib/auth/session";
import { getDb } from "@/lib/db/store";
import { transactionsOf, type Transaction } from "@/lib/services/ledger";
import { TransactionFilters, TransactionsTable } from "@/components/billing/TransactionsTable";
import { formatMoney } from "@/lib/utils";
import { RefundButton } from "./RefundButton";

export async function generateMetadata() {
  return { title: (await getTr())("Transactions") };
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;

function totals(rows: Transaction[], currency: "USD" | "INR") {
  const of = rows.filter((t) => t.currency === currency && t.provider !== "sandbox");
  const paid = of.filter((t) => t.kind !== "refund").reduce((s, t) => s + t.total, 0);
  const refunded = of.filter((t) => t.kind === "refund").reduce((s, t) => s + t.total, 0);
  const tax = of.reduce((s, t) => s + (t.kind === "refund" ? -t.tax : t.tax), 0);
  return { paid, refunded, tax, any: of.length > 0 };
}

export default async function AdminTransactionsPage({ searchParams }: { searchParams: Promise<{ from?: string; to?: string; kind?: string; org?: string }> }) {
  const tr = await getTr();
  await requireSuperAdmin();
  const q = await searchParams;
  const from = DATE.test(q.from ?? "") ? q.from : undefined;
  const to = DATE.test(q.to ?? "") ? q.to : undefined;
  const kind = ["plan", "credits", "refund"].includes(q.kind ?? "") ? q.kind : undefined;
  const db = await getDb();
  const org = q.org && db.organizations.some((o) => o.id === q.org) ? q.org : undefined;
  const rows = await transactionsOf(org ?? null, { from, to, kind, limit: 500 });
  const orgNames = Object.fromEntries(db.organizations.map((o) => [o.id, o.name]));
  const sums = (["INR", "USD"] as const).map((c) => ({ c, ...totals(rows, c) })).filter((x) => x.any);
  return (
    <div>
      <PageHeader title={tr("Transactions")} description={tr("Every payment and refund across organizations. Refunds go back through the provider the payment was made with.")} />
      {sums.length > 0 && (
        <div className="mb-6 grid gap-4 sm:grid-cols-3">
          <StatCard label={tr("Received")} value={sums.map((x) => formatMoney(x.paid, x.c)).join(" · ")} tone="green" />
          <StatCard label={tr("Refunded")} value={sums.map((x) => formatMoney(x.refunded, x.c)).join(" · ")} />
          <StatCard label={tr("GST collected")} value={sums.map((x) => formatMoney(x.tax, x.c)).join(" · ")} tone="violet" />
        </div>
      )}
      <div className="card">
        <TransactionFilters base="/admin/transactions" from={from} to={to} kind={kind} org={org} />
        <TransactionsTable rows={rows} orgNames={orgNames} action={(t) => (t.kind !== "refund" && t.provider !== "sandbox" && t.refunded < t.total - 0.005
          ? <RefundButton id={t.id} left={Math.round((t.total - t.refunded) * 100) / 100} currency={t.currency} plan={t.kind === "plan"} provider={t.provider} />
          : null)} />
      </div>
    </div>
  );
}
