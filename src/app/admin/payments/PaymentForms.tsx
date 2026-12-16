"use client";

import { useTr } from "#tr";
import { useRouter } from "next/navigation";
import { useActionState, useEffect, useState, useTransition } from "react";
import { Ban, CreditCard, IndianRupee, Plug, Send, Trash2 } from "lucide-react";
import { confirmDialog } from "@/components/ui/dialogs";
import { Badge } from "@/components/ui";
import { CopyButton, FormMessage, SubmitButton, type ActionState } from "@/components/ui/client";
import { cn } from "@/lib/utils";
import type { PaymentProvider, ProviderSummary } from "@/lib/services/payments";
import { removeProviderAction, removeWebhookSecretAction, saveProviderKeysAction, selectProviderAction, testProviderAction, testWebhookAction } from "./actions";

type Choice = PaymentProvider | "none";

const NAMES: Record<PaymentProvider, string> = { stripe: "Stripe", razorpay: "Razorpay" };

/** Which provider new payments use. */
export function ProviderPicker({ active, ready }: { active: Choice; ready: Record<PaymentProvider, boolean> }) {
  const tr = useTr();
  const router = useRouter();
  const [state, action] = useActionState<ActionState, FormData>(selectProviderAction, null);
  const [choice, setChoice] = useState<Choice>(active);
  useEffect(() => { if (state?.ok) router.refresh(); }, [state, router]);
  const options: { id: Choice; title: string; text: string; icon: typeof Ban }[] = [
    { id: "stripe", title: "Stripe", text: tr("Cards and wallets. Plans renew automatically."), icon: CreditCard },
    { id: "razorpay", title: "Razorpay", text: tr("UPI, cards and net banking. Plans are paid in advance and renewed by the customer."), icon: IndianRupee },
    { id: "none", title: tr("No online payments"), text: tr("Plans are changed by platform administrators. In development, changes are free."), icon: Ban },
  ];
  return (
    <form action={action} className="card mb-6 p-5">
      <h2 className="card-title">{tr("Payment provider")}</h2>
      <p className="mb-4 text-xs text-slate-500">{tr("Used for every new payment. Running subscriptions stay with the provider they were bought with.")}</p>
      <div className="grid gap-3 md:grid-cols-3" role="radiogroup" aria-label={tr("Payment provider")}>
        {options.map((o) => {
          const available = o.id === "none" || ready[o.id];
          return (
            <label key={o.id} className={cn("flex gap-3 rounded-xl border p-4 transition", choice === o.id ? "border-brand-500 bg-brand-50/60 ring-2 ring-brand-500/15" : "border-slate-200", available ? "cursor-pointer hover:border-brand-300" : "cursor-not-allowed opacity-60")}>
              <input type="radio" name="provider" value={o.id} checked={choice === o.id} disabled={!available} onChange={() => setChoice(o.id)} className="mt-1" />
              <span className="min-w-0">
                <span className="flex flex-wrap items-center gap-2 text-sm font-semibold text-slate-900">
                  <o.icon className="h-4 w-4 text-brand-600" />{o.title}
                  {active === o.id && <Badge tone="green">{tr("In use")}</Badge>}
                </span>
                <span className="mt-1 block text-xs text-slate-500">{available ? o.text : tr("Save this provider's keys first.")}</span>
              </span>
            </label>
          );
        })}
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <SubmitButton className="btn-primary" pendingText={tr("Saving…")} disabled={choice === active}>{tr("Save")}</SubmitButton>
        <FormMessage state={state} />
      </div>
    </form>
  );
}

/** Keys and currency of one provider. Saved secrets are never sent to the browser. */
export function ProviderForm({ provider, saved, webhookUrl, active, autoRate }: {
  provider: PaymentProvider;
  saved: ProviderSummary | null;
  webhookUrl: string;
  /** new payments use this provider, so its keys can't be removed */
  active: boolean;
  /** the automatic rate in use, when it is on and fresh */
  autoRate: number | null;
}) {
  const tr = useTr();
  const router = useRouter();
  const [state, action] = useActionState<ActionState, FormData>(saveProviderKeysAction.bind(null, provider), null);
  const [test, setTest] = useState<ActionState>(null);
  const [testing, start] = useTransition();
  const [v, setV] = useState({ keyId: saved?.keyId ?? "", currency: saved?.currency ?? (provider === "razorpay" ? "INR" : "USD"), inrPerUsd: saved?.manualInrPerUsd ? String(saved.manualInrPerUsd) : "" });
  const [secrets, setSecrets] = useState({ secret: "", webhookSecret: "" });
  useEffect(() => {
    if (!state?.ok) return;
    setSecrets({ secret: "", webhookSecret: "" });
    router.refresh();
  }, [state, router]);
  const stored = saved && !saved.fromEnv;
  return (
    <form action={action} className="card" autoComplete="off">
      <div className="card-header">
        <div>
          <h2 className="card-title flex items-center gap-2">{NAMES[provider]}{saved && <Badge tone={saved.live ? "green" : "amber"}>{saved.live ? tr("Live mode") : tr("Test mode")}</Badge>}</h2>
          <p className="text-xs text-slate-500">
            {saved?.fromEnv ? tr("Using the key from the server's environment. Saving keys here replaces it.") : saved ? tr("Keys saved") : tr("Not set up yet")}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" className="btn-secondary btn-sm" disabled={!saved || testing} onClick={() => start(async () => setTest(await testProviderAction(provider)))}>
            <Plug className="h-3.5 w-3.5" />{" "}{testing ? tr("Testing…") : tr("Test keys")}
          </button>
          <button type="button" className="btn-secondary btn-sm" disabled={!saved?.hasWebhookSecret || testing} title={saved?.hasWebhookSecret ? undefined : tr("Save the webhook signing secret first.")}
            onClick={() => start(async () => setTest(await testWebhookAction(provider)))}>
            <Send className="h-3.5 w-3.5" />{" "}{tr("Test webhook")}
          </button>
        </div>
      </div>
      <div className="card-body space-y-4">
        {test && <FormMessage state={test} />}
        {provider === "razorpay" && (
          <label className="block"><span className="label">{tr("Key ID")}</span>
            <input name="keyId" value={v.keyId} onChange={(e) => setV({ ...v, keyId: e.target.value })} className="input font-mono text-xs" placeholder="rzp_test_…" required />
          </label>
        )}
        <label className="block"><span className="label">{provider === "stripe" ? tr("Secret key") : tr("Key secret")}</span>
          <input name="secret" type="password" autoComplete="new-password" value={secrets.secret} onChange={(e) => setSecrets({ ...secrets, secret: e.target.value })} className="input font-mono text-xs"
            placeholder={stored ? tr("Saved (ends in {0}). Leave empty to keep it.", saved.secretHint) : provider === "stripe" ? "sk_test_…" : ""} required={!stored} />
        </label>
        <label className="block"><span className="label">{tr("Webhook secret")}</span>
          <input name="webhookSecret" type="password" autoComplete="new-password" value={secrets.webhookSecret} onChange={(e) => setSecrets({ ...secrets, webhookSecret: e.target.value })} className="input font-mono text-xs"
            placeholder={stored && saved.hasWebhookSecret ? tr("Saved. Leave empty to keep it.") : provider === "stripe" ? "whsec_…" : ""} />
        </label>
        <div>
          <span className="label">{tr("Webhook URL")}</span>
          <div className="flex items-center gap-2"><code className="mono min-w-0 flex-1 truncate rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-700">{webhookUrl}</code><CopyButton value={webhookUrl} /></div>
          <p className="hint">{provider === "stripe"
            ? tr("Add it in Stripe with the events {0}.", "checkout.session.completed, checkout.session.async_payment_succeeded, customer.subscription.*, invoice.paid, charge.refunded, charge.dispute.*")
            : tr("Add it in Razorpay with the events {0}.", "order.paid, payment.captured, refund.processed, payment.dispute.*")}</p>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <label><span className="label">{tr("Charge in")}</span>
            <select name="currency" value={v.currency} onChange={(e) => setV({ ...v, currency: e.target.value as "USD" | "INR" })} className="input">
              <option value="INR">{tr("Indian rupee (INR)")}</option>
              <option value="USD">{tr("US dollar (USD)")}</option>
            </select>
          </label>
          <label><span className="label">{tr("Rupees per US dollar")}</span>
            <input name="inrPerUsd" type="number" step="0.0001" min="0.0001" value={v.inrPerUsd} onChange={(e) => setV({ ...v, inrPerUsd: e.target.value })} className="input" required={v.currency === "INR"} />
          </label>
        </div>
        <p className="hint">{autoRate
          ? tr("Charging with the automatic rate: ₹{0} per US dollar. The rate entered here is used when the automatic rate can't be fetched for 3 days.", autoRate)
          : tr("Plan and top-up prices are set in US dollars. When charging in rupees they are converted with this rate.")}</p>
        <div className="flex flex-wrap items-center gap-3">
          <SubmitButton className="btn-primary" pendingText={tr("Checking keys…")}>{tr("Save")}</SubmitButton>
          <FormMessage state={state} />
        </div>
        {stored && (
          <div className="flex flex-wrap items-center gap-4 border-t border-slate-100 pt-3 text-xs">
            {saved.hasWebhookSecret && (
              <button type="button" className="inline-flex items-center gap-1 text-slate-600 hover:text-red-700" disabled={testing} onClick={async () => {
                if (!(await confirmDialog({ title: tr("Remove the webhook secret?"), message: tr("Events from {0} are refused until a new secret is saved. Payments made on the checkout page are still applied when the customer returns.", NAMES[provider]), confirmLabel: tr("Remove secret"), danger: true }))) return;
                start(async () => { const r = await removeWebhookSecretAction(provider); setTest(r); if (r?.ok) router.refresh(); });
              }}><Trash2 className="h-3.5 w-3.5" />{tr("Remove webhook secret")}</button>
            )}
            <button type="button" className="inline-flex items-center gap-1 text-slate-600 hover:text-red-700 disabled:cursor-not-allowed disabled:opacity-50" disabled={active || testing}
              title={active ? tr("New payments use this provider. Choose another provider (or none) first.") : undefined} onClick={async () => {
                if (!(await confirmDialog({ title: tr("Remove the {0} keys?", NAMES[provider]), message: tr("The keys and webhook secret are deleted from this server. Payments can't be taken or refunded through {0} until keys are saved again.", NAMES[provider]), confirmLabel: tr("Remove keys"), danger: true }))) return;
                start(async () => { const r = await removeProviderAction(provider); setTest(r); if (r?.ok) router.refresh(); });
              }}><Trash2 className="h-3.5 w-3.5" />{tr("Remove keys")}</button>
          </div>
        )}
      </div>
    </form>
  );
}
