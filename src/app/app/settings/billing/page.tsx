import Link from "next/link";
import { getTr } from "@/lib/i18n/server";
import { Alert, PageHeader, StatCard } from "@/components/ui";
import { PlanCards } from "@/components/PlanCards";
import { requireOrgSession } from "@/lib/auth/session";
import { getDb } from "@/lib/db/store";
import { effectiveCertificateLimit, effectiveStaffLimit, getPlan, monthlyIssued, offeredPlans, staffCount } from "@/lib/services/plans";
import { activeContractFor } from "@/lib/services/contracts";
import { formatDate, formatNumber } from "@/lib/utils";
import { aiAllowance, creditPriceList } from "@/lib/ai/credits";
import { AiCreditMeter } from "@/components/ai/AiCreditMeter";
import { billingPortalAction, buyCreditPackAction, changePlanAction, checkCouponAction, confirmRazorpayAction, quoteAction } from "../actions";
import { PortalButton } from "./PortalButton";
import { BillingProfileForm } from "./BillingProfileForm";
import { billingAccount, hasLiveSubscription, hasPrepaidPeriod, syncStripeAccount, type BillingAccount } from "@/lib/services/billing";
import { billingProfile, billingSettings, GST_STATES, taxRates } from "@/lib/services/ledger";
import { billingMode, providerSummary } from "@/lib/services/payments";
import { countryOptions } from "@/lib/services/countries";
import { CreditPacks } from "@/components/ai/CreditPacks";
import { monthStart } from "@/lib/ai/credits";
import { SettingsTabs } from "../SettingsTabs";

export async function generateMetadata() {
  return { title: (await getTr())("Plan & billing") };
}

function subscriptionLine(a: BillingAccount) {
  if (hasPrepaidPeriod(a)) return `Your plan is paid until ${formatDate(a.currentPeriodEnd!.slice(0, 10))}. It doesn't renew by itself.`;
  if (!hasLiveSubscription(a)) return "Payment methods, invoices and receipts.";
  const date = a.currentPeriodEnd ? formatDate(a.currentPeriodEnd.slice(0, 10)) : null;
  if (!date) return "Your subscription is active.";
  return a.cancelAtPeriodEnd ? `Your subscription ends on ${date}.` : `Your subscription renews on ${date}.`;
}

export default async function BillingPage({ searchParams }: { searchParams: Promise<{ checkout?: string }> }) {
  const tr = await getTr();
  const { checkout } = await searchParams;
  const { user, org } = await requireOrgSession("billing.manage");
  // a change approved on Stripe's page, or a renewal, shows up even when the webhook hasn't arrived
  await syncStripeAccount(org.id, checkout === "success");
  const db = await getDb();
  const plan = getPlan(db, org);
  const certLimit = effectiveCertificateLimit(db, org);
  const seatLimit = effectiveStaffLimit(db, org);
  const contract = await activeContractFor(org.id);
  const used = monthlyIssued(db, org.id);
  const ai = aiAllowance(db, org);
  const mode = await billingMode();
  const account = await billingAccount(org.id);
  const prepaid = hasPrepaidPeriod(account);
  const provider = mode === "stripe" || mode === "razorpay" ? await providerSummary(mode) : null;
  const charge = provider && { currency: provider.currency, inrPerUsd: provider.inrPerUsd };
  const canOpenPortal = Boolean(account?.customerId && (await providerSummary("stripe")));
  const settings = await billingSettings();
  const profile = await billingProfile(org.id);
  const rates = taxRates(settings, profile ?? { country: org.country || "IN", state: "" });
  const taxNote = rates.length ? `Prices exclude GST (${rates.map((r) => `${r.name} ${r.percent}%`).join(" + ")}), added when you pay.` : null;
  const pendingPlan = account?.pending ? db.plans.find((p) => p.id === account.pending!.planId) : null;
  const nextPlan = prepaid && account?.next ? db.plans.find((p) => p.id === account.next!.planId) : null;
  const online = mode !== "off";
  return (
    <div>
      <PageHeader title={tr("Settings")} description={tr("Subscription, usage and limits.")} />
      <SettingsTabs active="billing" />
      {checkout === "success" && <Alert tone="green" className="mb-6" title={tr("Thank you, your payment was received")}>{tr("Your plan or credits are updated as soon as the payment is confirmed, usually within a few seconds.")}</Alert>}
      {checkout === "cancelled" && <Alert tone="blue" className="mb-6">{tr("The payment was cancelled. Nothing was charged.")}</Alert>}
      {account?.status === "past_due" && <Alert tone="amber" className="mb-6" title={tr("Your last payment failed")}>{tr("Update your payment method under Manage billing to keep your plan.")}</Alert>}
      {account?.pending && (
        <Alert tone="amber" className="mb-6" title={tr("Your change to {0} is waiting for payment", `${tr(pendingPlan?.name ?? account.pending.planId)} (${tr(account.pending.cycle)})`)}>
          {tr("Your bank asked you to approve the payment. Your current plan stays until it is paid; the change is dropped on {0} if it isn't.", formatDate(account.pending.expiresAt.slice(0, 10)))}{" "}
          {account.pending.invoiceUrl && <a href={account.pending.invoiceUrl} className="font-semibold underline">{tr("Approve payment")}</a>}
        </Alert>
      )}
      {nextPlan && account?.next && (
        <Alert tone="blue" className="mb-6" title={tr("{0} starts on {1}", `${tr(nextPlan.name)} (${tr(account.next.cycle)})`, formatDate(account.currentPeriodEnd!.slice(0, 10)))}>
          {tr("It is paid until {0}. Your current plan stays until then.", formatDate(account.next.periodEnd.slice(0, 10)))}
        </Alert>
      )}
      {contract?.status === "renewal_due" && (
        <Alert tone="amber" className="mb-6" title={tr("Enterprise contract renewal due")}>
          {tr("Your Enterprise contract ended on {0}. Please contact sales to renew.", formatDate(contract.endDate))}
        </Alert>
      )}
      {contract && contract.status === "active" && org.planId === "enterprise" && (
        <Alert tone="blue" className="mb-6" title={tr("Enterprise contract active")}>
          {tr("Term: {0} – {1} · Agreed price: ${2}/{3}", formatDate(contract.startDate), formatDate(contract.endDate), contract.agreedPriceUsd.toLocaleString("en-US"), tr(contract.billingCycle))}
        </Alert>
      )}
      <div className="mb-6 grid gap-4 sm:grid-cols-3">
        <StatCard label={tr("Current plan")} value={tr(plan.name)} hint={tr("Billed {0}", org.billingCycle)} />
        <StatCard label={tr("Certificates this month")} value={`${formatNumber(used)} / ${certLimit < 0 ? "∞" : formatNumber(certLimit)}`} tone="green" />
        <StatCard label={tr("Team seats")} value={`${staffCount(db, org.id)} / ${seatLimit < 0 ? "∞" : seatLimit}`} tone="violet" />
      </div>
      <AiCreditMeter allowance={ai} prices={creditPriceList(db)} />
      <CreditPacks
        packs={db.aiCreditPacks.filter((p) => p.active).map((p) => ({ id: p.id, name: p.name, credits: p.credits, priceUsd: p.priceUsd }))}
        purchases={db.aiCreditPurchases.filter((p) => p.organizationId === org.id && p.createdAt >= monthStart().toISOString()).map((p) => ({ id: p.id, packName: p.packName, credits: p.credits, priceUsd: p.priceUsd, createdAt: p.createdAt }))}
        unlimited={ai.limit < 0}
        buy={buyCreditPackAction}
        onPaid={confirmRazorpayAction}
        charge={charge}
        quote={online ? quoteAction : undefined}
        checkCoupon={online ? checkCouponAction : undefined}
      />
      {mode === "sandbox" && <Alert tone="blue" className="mb-6">{tr("Billing is in sandbox mode: plan changes and credit top-ups apply instantly without charge.")}</Alert>}
      {mode === "off" && <Alert tone="amber" className="mb-6">{tr("Online payments aren't set up yet. Please contact support to change your plan.")}</Alert>}
      <div className="card mb-6 flex flex-wrap items-center justify-between gap-3 p-5">
        <div>
          <h2 className="card-title">{tr("Payments and invoices")}</h2>
          <p className="text-sm text-slate-500">{account && (canOpenPortal || prepaid) ? tr.message(subscriptionLine(account)) : tr("Every payment, with its invoice to download.")}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link href="/app/settings/transactions" className="btn-secondary">{tr("Transactions and invoices")}</Link>
          {canOpenPortal && <PortalButton open={billingPortalAction} />}
        </div>
      </div>
      <PlanCards
        plans={offeredPlans(db, org.planId)} current={org.planId} currentCycle={org.billingCycle} onChange={changePlanAction} onPaid={confirmRazorpayAction} charge={charge}
        prepaidCycle={prepaid && mode === "razorpay" ? account!.cycle : null} subscribed={hasLiveSubscription(account)}
        pending={account?.pending ? { planId: account.pending.planId, cycle: account.pending.cycle, invoiceUrl: account.pending.invoiceUrl } : null}
        quote={online ? quoteAction : undefined} checkCoupon={online ? checkCouponAction : undefined} taxNote={taxNote}
        enquiryDefaults={{ name: user.name, workEmail: user.email, organizationName: org.name }}
      />
      <div className="mt-8">
        <BillingProfileForm profile={profile} fallback={{ name: org.name, email: org.email, country: org.country ?? "IN" }} countries={countryOptions(db, profile?.country)} states={GST_STATES} gst={settings.gstEnabled} />
      </div>
    </div>
  );
}
