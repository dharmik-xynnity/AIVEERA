import { getTr } from "@/lib/i18n/server";
import { Alert, PageHeader } from "@/components/ui";
import { requireSuperAdmin } from "@/lib/auth/session";
import { activeProvider, billingMode, providerSummary } from "@/lib/services/payments";
import { billingSettings, effectiveRate, GST_STATES } from "@/lib/services/ledger";
import { appUrl } from "@/lib/utils";
import { ProviderForm, ProviderPicker } from "./PaymentForms";
import { BillingSettingsForm } from "./BillingSettingsForm";

export async function generateMetadata() {
  return { title: (await getTr())("Payments") };
}

export default async function PaymentsPage() {
  const tr = await getTr();
  await requireSuperAdmin();
  const [active, mode, stripe, razorpay, settings] = await Promise.all([activeProvider(), billingMode(), providerSummary("stripe"), providerSummary("razorpay"), billingSettings()]);
  const autoRate = effectiveRate(null, settings);
  return (
    <div>
      <PageHeader title={tr("Payments")} description={tr("Choose the payment provider organizations pay through, and enter its keys. Keys are stored encrypted and never shown again.")} />
      {mode === "off" && <Alert tone="amber" className="mb-6">{tr("No payments can be taken: organizations are asked to contact support to change their plan.")}</Alert>}
      {mode === "sandbox" && <Alert tone="blue" className="mb-6">{tr("Billing is in sandbox mode: plan changes and credit top-ups apply instantly without charge.")}</Alert>}
      <ProviderPicker key={active} active={active} ready={{ stripe: Boolean(stripe), razorpay: Boolean(razorpay) }} />
      <div className="grid items-start gap-6 xl:grid-cols-2">
        <ProviderForm provider="stripe" saved={stripe} webhookUrl={`${appUrl()}/api/stripe/webhook`} active={active === "stripe"} autoRate={stripe?.currency === "INR" ? autoRate : null} />
        <ProviderForm provider="razorpay" saved={razorpay} webhookUrl={`${appUrl()}/api/razorpay/webhook`} active={active === "razorpay"} autoRate={razorpay?.currency === "INR" ? autoRate : null} />
      </div>
      <BillingSettingsForm settings={settings} states={GST_STATES} />
    </div>
  );
}
