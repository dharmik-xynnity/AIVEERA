"use client";

import { useTr } from "#tr";
import { useActionState, useState } from "react";
import { FormMessage, SubmitButton, type ActionState } from "@/components/ui/client";
import { CountrySelect } from "@/components/CountrySelect";
import type { CountryOption } from "@/lib/services/countries";
import type { BillingProfile } from "@/lib/services/ledger";
import { saveBillingProfileAction } from "../actions";

/** The organization's details printed on invoices; the state decides CGST + SGST or IGST. */
export function BillingProfileForm({ profile, fallback, countries, states, gst }: {
  profile: BillingProfile | null;
  fallback: { name: string; email: string; country: string };
  countries: CountryOption[];
  states: Record<string, string>;
  /** GST is charged, so the state and GSTIN matter */
  gst: boolean;
}) {
  const tr = useTr();
  const [state, action] = useActionState<ActionState, FormData>(saveBillingProfileAction, null);
  const [country, setCountry] = useState(profile?.country ?? (fallback.country || "IN"));
  return (
    <form action={action} className="card mb-6">
      <div className="card-header">
        <div>
          <h2 className="card-title">{tr("Invoice details")}</h2>
          <p className="text-xs text-slate-500">{gst ? tr("Printed on your invoices. Add your GSTIN to claim input tax credit; your state decides whether CGST and SGST or IGST is charged.") : tr("Printed on your invoices.")}</p>
        </div>
      </div>
      <div className="card-body grid gap-4 sm:grid-cols-2">
        <div><label className="label" htmlFor="bp-name">{tr("Legal name")}</label><input id="bp-name" name="legalName" className="input" defaultValue={profile?.legalName ?? ""} placeholder={fallback.name} maxLength={200} /></div>
        <div><label className="label" htmlFor="bp-email">{tr("Email for invoices")}</label><input id="bp-email" name="email" type="email" className="input" defaultValue={profile?.email ?? ""} placeholder={fallback.email} maxLength={200} /></div>
        <div><label className="label" htmlFor="bp-country">{tr("Country")}</label><CountrySelect id="bp-country" countries={countries} value={country} onChange={(e) => setCountry(e.target.value)} /></div>
        {country === "IN" ? (
          <div>
            <label className="label" htmlFor="bp-state">{tr("State")}</label>
            <select id="bp-state" name="state" className="input" defaultValue={profile?.state ?? ""}>
              <option value="">{tr("Select a state")}</option>
              {Object.entries(states).sort((a, b) => a[1].localeCompare(b[1])).map(([code, name]) => <option key={code} value={code}>{name}</option>)}
            </select>
          </div>
        ) : <div />}
        {country === "IN" && (
          <div><label className="label" htmlFor="bp-gstin">{tr("GSTIN (optional)")}</label><input id="bp-gstin" name="gstin" className="input mono uppercase" defaultValue={profile?.gstin ?? ""} placeholder="24ABCDE1234F1Z5" maxLength={15} /></div>
        )}
        <div className={country === "IN" ? "" : "sm:col-span-2"}><label className="label" htmlFor="bp-address">{tr("Billing address")}</label><input id="bp-address" name="address" className="input" defaultValue={profile?.address ?? ""} placeholder={tr("Street, city, postal code")} maxLength={500} /></div>
      </div>
      <div className="flex items-center justify-end gap-3 border-t border-slate-100 px-5 py-3">
        <FormMessage state={state} />
        <SubmitButton>{tr("Save invoice details")}</SubmitButton>
      </div>
    </form>
  );
}
