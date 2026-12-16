"use client";

import { useTr } from "#tr";
import { useRouter } from "next/navigation";
import { useActionState, useEffect } from "react";
import { FileText, Receipt } from "lucide-react";
import { Badge } from "@/components/ui";
import { FormMessage, SubmitButton, type ActionState } from "@/components/ui/client";
import type { EnterpriseContract } from "@/lib/services/contracts";
import type { PlanId } from "@/lib/types";
import { recordManualPaymentAction, saveEnterpriseContractAction } from "../../actions";

const STATUS_TONE = { active: "green", renewal_due: "amber", ended: "red" } as const;

export function EnterpriseContractCard({
  orgId,
  contract,
  plans,
  limits,
}: {
  orgId: string;
  contract: EnterpriseContract | null;
  plans: { id: PlanId; name: string }[];
  limits: {
    certificateLimit: number | null;
    staffLimit: number | null;
    aiCreditsMonthly: number | null;
  };
}) {
  const tr = useTr();
  const router = useRouter();
  const [contractState, contractAction] = useActionState<ActionState, FormData>(saveEnterpriseContractAction.bind(null, orgId), null);
  const [payState, payAction] = useActionState<ActionState, FormData>(recordManualPaymentAction.bind(null, orgId), null);

  useEffect(() => {
    if (contractState?.ok || payState?.ok) router.refresh();
  }, [contractState, payState, router]);

  const today = new Date().toISOString().slice(0, 10);
  const nextYear = new Date(Date.now() + 365 * 864e5).toISOString().slice(0, 10);
  const txId = payState?.data?.txId as string | undefined;

  return (
    <div className="mt-6 grid gap-6 xl:grid-cols-2">
      <form action={contractAction} className="card card-body space-y-4">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 className="card-title">{tr("Enterprise contract & limits")}</h2>
            <p className="text-xs text-slate-500">{tr("Assigns Enterprise with a contract term and optional per-organization limit overrides.")}</p>
          </div>
          {contract && <Badge tone={STATUS_TONE[contract.status]}>{tr(contract.status)}</Badge>}
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className="label text-xs">{tr("Start date")}</label>
            <input type="date" name="startDate" defaultValue={contract?.startDate ?? today} required className="input" />
          </div>
          <div>
            <label className="label text-xs">{tr("End date")}</label>
            <input type="date" name="endDate" defaultValue={contract?.endDate ?? nextYear} required className="input" />
          </div>
          <div>
            <label className="label text-xs">{tr("Agreed price (USD)")}</label>
            <input type="number" step="0.01" min={0} name="agreedPriceUsd" defaultValue={contract?.agreedPriceUsd ?? 0} required className="input" />
          </div>
          <div>
            <label className="label text-xs">{tr("Billing cycle")}</label>
            <select name="billingCycle" defaultValue={contract?.billingCycle ?? "yearly"} className="input">
              <option value="yearly">{tr("Yearly")}</option>
              <option value="monthly">{tr("Monthly")}</option>
            </select>
          </div>
          <div>
            <label className="label text-xs">{tr("When contract ends")}</label>
            <select name="endAction" defaultValue={contract?.endAction ?? "renewal"} className="input">
              <option value="renewal">{tr("Mark for renewal")}</option>
              <option value="downgrade">{tr("Move to agreed plan")}</option>
            </select>
          </div>
          <div>
            <label className="label text-xs">{tr("Agreed plan if moved")}</label>
            <select name="fallbackPlanId" defaultValue={contract?.fallbackPlanId ?? "free"} className="input">
              {plans.filter((p) => p.id !== "enterprise").map((p) => (
                <option key={p.id} value={p.id}>{tr(p.name)}</option>
              ))}
            </select>
          </div>
        </div>

        <div className="border-t border-slate-100 pt-3">
          <p className="label text-xs">{tr("Custom limit overrides (blank = plan default, -1 = unlimited)")}</p>
          <div className="grid gap-3 sm:grid-cols-3">
            <div>
              <label className="label text-xs">{tr("Certificates / mo")}</label>
              <input type="number" min={-1} name="customCertificateLimit" defaultValue={limits.certificateLimit ?? ""} placeholder={tr("Plan default")} className="input" />
            </div>
            <div>
              <label className="label text-xs">{tr("Team seats")}</label>
              <input type="number" min={-1} name="customStaffLimit" defaultValue={limits.staffLimit ?? ""} placeholder={tr("Plan default")} className="input" />
            </div>
            <div>
              <label className="label text-xs">{tr("AI credits / mo")}</label>
              <input type="number" min={-1} name="customAiCreditsMonthly" defaultValue={limits.aiCreditsMonthly ?? ""} placeholder={tr("Plan default")} className="input" />
            </div>
          </div>
        </div>

        <div>
          <label className="label text-xs">{tr("Contract notes")}</label>
          <textarea name="notes" rows={2} defaultValue={contract?.notes ?? ""} className="input" placeholder={tr("PO number, SLA terms, renewal contact...")} />
        </div>

        <FormMessage state={contractState} />
        <div className="flex justify-end">
          <SubmitButton>{tr("Save contract")}</SubmitButton>
        </div>
      </form>

      <form action={payAction} className="card card-body space-y-4">
        <div className="flex items-center gap-2">
          <Receipt className="h-4 w-4 text-brand-600" />
          <div>
            <h2 className="card-title">{tr("Record manual payment")}</h2>
            <p className="text-xs text-slate-500">{tr("Creates a billing transaction and issues a downloadable GST invoice.")}</p>
          </div>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className="label text-xs">{tr("Amount (USD base)")}</label>
            <input type="number" step="0.01" min={0.01} name="amountUsd" defaultValue={contract?.agreedPriceUsd || ""} required className="input" placeholder="1200.00" />
          </div>
          <div>
            <label className="label text-xs">{tr("Invoice currency")}</label>
            <select name="currency" defaultValue="" className="input">
              <option value="">{tr("Auto (by billing profile)")}</option>
              <option value="USD">USD</option>
              <option value="INR">INR</option>
            </select>
          </div>
        </div>

        <div>
          <label className="label text-xs">{tr("Payment reference")}</label>
          <input name="paymentRef" className="input" placeholder={tr("e.g. WIRE-2026-0042 (blank to auto-generate)")} />
        </div>

        <div>
          <label className="label text-xs">{tr("Description")}</label>
          <input name="description" required defaultValue={tr("Enterprise plan contract payment")} className="input" />
        </div>

        <FormMessage state={payState} />
        {txId && (
          <a href={`/api/billing/invoice/${txId}`} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 text-sm font-medium text-brand-600 hover:underline">
            <FileText className="h-4 w-4" />{tr("Download GST invoice PDF")}
          </a>
        )}
        <div className="flex justify-end">
          <SubmitButton>{tr("Record payment & issue invoice")}</SubmitButton>
        </div>
      </form>
    </div>
  );
}
