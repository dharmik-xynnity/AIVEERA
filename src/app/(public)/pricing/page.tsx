import { getTr } from "@/lib/i18n/server";
import { PlanCards } from "@/components/PlanCards";
import { offeredPlans } from "@/lib/services/plans";
import { getDb } from "@/lib/db/store";
import { billingMode, providerSummary } from "@/lib/services/payments";
import { billingSettings } from "@/lib/services/ledger";

export async function generateMetadata() {
  return { title: (await getTr())("Pricing") };
}

export default async function Pricing() {
  const tr = await getTr();
  // prices in the currency customers are charged in (rupees with Razorpay, or Stripe in INR)
  const mode = await billingMode();
  const provider = mode === "stripe" || mode === "razorpay" ? await providerSummary(mode) : null;
  const charge = provider?.currency === "INR" && provider.inrPerUsd ? { currency: provider.currency, inrPerUsd: provider.inrPerUsd } : null;
  const settings = await billingSettings();
  const taxNote = settings.gstEnabled && settings.gstRate > 0 ? `Prices exclude ${settings.gstRate}% GST, added for customers in India.` : null;
  return (
    <section className="mx-auto max-w-7xl px-4 py-16 sm:px-6">
      <div className="mx-auto mb-10 max-w-2xl text-center">
        <h1 className="text-4xl font-semibold tracking-tight">{tr("Simple, scalable pricing")}</h1>
        <p className="mt-3 text-slate-500">{tr("Public verification is always free and unlimited for verifiers.")}</p>
      </div>
      <PlanCards plans={offeredPlans(await getDb())} publicMode charge={charge} taxNote={taxNote} />
    </section>
  );
}
