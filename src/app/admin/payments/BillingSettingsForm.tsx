"use client";

import { useTr } from "#tr";
import { useRouter } from "next/navigation";
import { useActionState, useEffect, useState } from "react";
import { FormMessage, SubmitButton, type ActionState } from "@/components/ui/client";
import type { BillingSettings } from "@/lib/services/ledger";
import { formatDateTime } from "@/lib/utils";
import { saveBillingSettingsAction } from "./actions";

/** GST, the seller details printed on invoices, and the automatic rupee rate. */
export function BillingSettingsForm({ settings, states }: { settings: BillingSettings; states: Record<string, string> }) {
  const tr = useTr();
  const router = useRouter();
  const [state, action] = useActionState<ActionState, FormData>(saveBillingSettingsAction, null);
  const [gst, setGst] = useState(settings.gstEnabled);
  const [auto, setAuto] = useState(settings.rateAuto);
  useEffect(() => { if (state?.ok) router.refresh(); }, [state, router]);
  return (
    <form action={action} className="card mt-6">
      <div className="card-header">
        <div>
          <h2 className="card-title">{tr("Tax, invoices and exchange rate")}</h2>
          <p className="text-xs text-slate-500">{tr("Used for both providers. Invoices are numbered per financial year (April to March).")}</p>
        </div>
      </div>
      <div className="card-body space-y-5">
        <fieldset className="space-y-3">
          <label className="flex items-start gap-2 text-sm font-medium text-slate-900">
            <input type="checkbox" name="gstEnabled" checked={gst} onChange={(e) => setGst(e.target.checked)} className="mt-0.5" />
            <span>{tr("Charge GST")}<span className="block text-xs font-normal text-slate-500">{tr("Added on top of the price for customers in India: CGST and SGST in your state, IGST in other states. Customers abroad pay no GST.")}</span></span>
          </label>
          <div className="grid gap-3 sm:grid-cols-3">
            <label><span className="label">{tr("GST rate (%)")}</span><input name="gstRate" type="number" min="0" max="99" step="0.01" defaultValue={settings.gstRate} className="input" /></label>
            <label className="sm:col-span-2"><span className="label">{tr("Legal name")}</span><input name="sellerName" defaultValue={settings.sellerName} className="input" maxLength={200} required={gst} /></label>
            <label><span className="label">{tr("GSTIN")}</span><input name="sellerGstin" defaultValue={settings.sellerGstin} className="input mono uppercase" maxLength={15} placeholder="24ABCDE1234F1Z5" required={gst} /></label>
            <label><span className="label">{tr("State")}</span>
              <select name="sellerState" defaultValue={settings.sellerState} className="input" required={gst}>
                <option value="">{tr("Select a state")}</option>
                {Object.entries(states).sort((a, b) => a[1].localeCompare(b[1])).map(([code, name]) => <option key={code} value={code}>{name} ({code})</option>)}
              </select>
            </label>
            <label><span className="label">{tr("Invoice number prefix")}</span><input name="invoicePrefix" defaultValue={settings.invoicePrefix} className="input mono uppercase" maxLength={10} /></label>
            <label className="sm:col-span-3"><span className="label">{tr("Address on invoices")}</span><textarea name="sellerAddress" defaultValue={settings.sellerAddress} rows={2} className="input" maxLength={500} /></label>
          </div>
        </fieldset>
        <fieldset className="space-y-3 border-t border-slate-100 pt-4">
          <label className="flex items-start gap-2 text-sm font-medium text-slate-900">
            <input type="checkbox" name="rateAuto" checked={auto} onChange={(e) => setAuto(e.target.checked)} className="mt-0.5" />
            <span>{tr("Update the rupee rate every day")}<span className="block text-xs font-normal text-slate-500">{tr("Fetches the European Central Bank's US dollar to rupee rate once a day (frankfurter.app, no key needed). The rate entered for each provider is used if fetching fails for 3 days.")}</span></span>
          </label>
          <div className="grid gap-3 sm:grid-cols-3">
            <label><span className="label">{tr("Margin (%)")}</span><input name="rateMargin" type="number" min="0" max="20" step="0.01" defaultValue={settings.rateMargin} className="input" disabled={!auto} /></label>
            <p className="self-end text-xs text-slate-500 sm:col-span-2">
              {settings.rateAutoValue && settings.rateAutoAt
                ? tr("Last rate: ₹{0} per US dollar ({1}).", settings.rateAutoValue, formatDateTime(settings.rateAutoAt))
                : tr("No rate fetched yet. It is fetched when you save.")}
            </p>
          </div>
        </fieldset>
        <div className="flex flex-wrap items-center gap-3">
          <SubmitButton className="btn-primary" pendingText={tr("Saving…")}>{tr("Save")}</SubmitButton>
          <FormMessage state={state} />
        </div>
      </div>
    </form>
  );
}
