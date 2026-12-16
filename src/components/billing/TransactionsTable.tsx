import { useTr } from "#tr";
import { Receipt } from "lucide-react";
import { Badge, EmptyState } from "@/components/ui";
import type { Transaction } from "@/lib/services/ledger";
import { cn, formatDate, formatMoney } from "@/lib/utils";

const STATUS: Record<Transaction["status"], { label: string; tone: "green" | "amber" | "red" | "slate" | "blue" }> = {
  paid: { label: "Paid", tone: "green" },
  refunded: { label: "Refunded", tone: "slate" },
  partially_refunded: { label: "Partly refunded", tone: "amber" },
  disputed: { label: "Disputed", tone: "red" },
  dispute_lost: { label: "Dispute lost", tone: "red" },
};

/** Payments and refunds with their invoices. `action` adds a cell per row (Admin: refund). */
export function TransactionsTable({ rows, orgNames, action }: {
  rows: Transaction[];
  /** shows the organization column (Admin) */
  orgNames?: Record<string, string>;
  action?: (t: Transaction) => React.ReactNode;
}) {
  const tr = useTr();
  if (!rows.length) return <EmptyState icon={Receipt} title={tr("No transactions yet")} description={tr("Payments and refunds appear here with their invoices.")} />;
  return (
    <div className="overflow-x-auto">
      <table className="table">
        <thead>
          <tr>
            <th>{tr("Date")}</th>
            <th>{tr("Invoice")}</th>
            {orgNames && <th>{tr("Organization")}</th>}
            <th>{tr("Description")}</th>
            <th className="text-right">{tr("Amount")}</th>
            <th>{tr("Status")}</th>
            <th className="text-right">{tr("Documents")}</th>
            {action && <th />}
          </tr>
        </thead>
        <tbody>
          {rows.map((t) => {
            const refund = t.kind === "refund";
            return (
              <tr key={t.id}>
                <td className="whitespace-nowrap text-slate-600">{formatDate(t.createdAt.slice(0, 10))}</td>
                <td className="mono whitespace-nowrap text-xs">{t.invoiceNumber ?? "—"}</td>
                {orgNames && <td className="text-sm">{orgNames[t.organizationId] ?? t.organizationId}</td>}
                <td className="text-sm">
                  {tr.message(t.description)}
                  {t.couponCode && <span className="ml-1.5 rounded bg-emerald-50 px-1.5 py-0.5 text-[11px] font-medium text-emerald-700">{t.couponCode}</span>}
                  {t.provider === "sandbox" && <span className="ml-1.5 rounded bg-amber-50 px-1.5 py-0.5 text-[11px] font-medium text-amber-700">{tr("not charged")}</span>}
                  {t.tax > 0 && <p className="text-xs text-slate-500">{tr("incl. {0}", t.taxLines.map((l) => `${l.name} ${formatMoney(l.amount, t.currency)}`).join(", "))}</p>}
                </td>
                <td className={cn("whitespace-nowrap text-right tabular-nums", refund && "text-red-700")}>
                  {formatMoney(refund ? -t.total : t.total, t.currency)}
                  {!refund && t.refunded > 0 && <p className="text-xs text-slate-500">{tr("{0} refunded", formatMoney(t.refunded, t.currency))}</p>}
                </td>
                <td>{refund ? <Badge tone="slate">{tr("Refund")}</Badge> : <Badge tone={STATUS[t.status].tone}>{tr(STATUS[t.status].label)}</Badge>}</td>
                <td className="whitespace-nowrap text-right text-sm">
                  <a href={`/api/billing/invoice/${t.id}`} className="font-medium text-brand-700 hover:underline">{refund ? tr("Credit note") : tr("Invoice")}</a>
                  {" · "}
                  <a href={`/api/billing/invoice/${t.id}?view=1`} target="_blank" rel="noopener" className="text-slate-600 hover:underline">{tr("View")}</a>
                  {t.providerInvoiceUrl && <>{" · "}<a href={t.providerInvoiceUrl} target="_blank" rel="noopener noreferrer" className="text-slate-600 hover:underline">{tr("Receipt")}</a></>}
                </td>
                {action && <td className="text-right">{action(t)}</td>}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** Date range and kind filters, with CSV export of what is shown. */
export function TransactionFilters({ base, from, to, kind, org }: { base: string; from?: string; to?: string; kind?: string; org?: string }) {
  const tr = useTr();
  const q = new URLSearchParams(Object.entries({ from, to, kind, org }).filter(([, v]) => v) as [string, string][]).toString();
  return (
    <form method="get" action={base} className="flex flex-wrap items-end gap-3 border-b border-slate-100 px-5 py-3">
      {org && <input type="hidden" name="org" value={org} />}
      <div><label className="label" htmlFor="tx-from">{tr("From")}</label><input id="tx-from" name="from" type="date" className="input h-9" defaultValue={from} /></div>
      <div><label className="label" htmlFor="tx-to">{tr("To")}</label><input id="tx-to" name="to" type="date" className="input h-9" defaultValue={to} /></div>
      <div>
        <label className="label" htmlFor="tx-kind">{tr("Type")}</label>
        <select id="tx-kind" name="kind" className="input h-9" defaultValue={kind ?? ""}>
          <option value="">{tr("All")}</option>
          <option value="plan">{tr("Plans")}</option>
          <option value="credits">{tr("AI credits")}</option>
          <option value="refund">{tr("Refunds")}</option>
        </select>
      </div>
      <button className="btn-secondary h-9">{tr("Filter")}</button>
      <a href={`/api/billing/transactions${q ? `?${q}` : ""}`} className="btn-secondary h-9 ml-auto">{tr("Export CSV")}</a>
    </form>
  );
}
