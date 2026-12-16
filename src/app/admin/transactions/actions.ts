"use server";

import { revalidatePath } from "next/cache";
import { assertSuperAdmin } from "@/lib/auth/session";
import { mutate } from "@/lib/db/store";
import { actorContext, recordAudit } from "@/lib/services/audit";
import { refundStripe } from "@/lib/services/billing";
import { transactionById } from "@/lib/services/ledger";
import { refundRazorpay } from "@/lib/services/razorpay";
import type { ActionState } from "@/components/ui/client";

/** Refunds (part of) a payment through the provider it was paid with. */
export async function refundTransactionAction(id: string, amount: number, endPlan: boolean): Promise<ActionState> {
  let s;
  try {
    s = await assertSuperAdmin();
  } catch (e) {
    return { error: (e as Error).message };
  }
  const tx = await transactionById(String(id));
  if (!tx || tx.kind === "refund") return { error: "That payment no longer exists." };
  if (tx.provider === "sandbox") return { error: "Sandbox payments were never charged, so there is nothing to refund." };
  const left = Math.round((tx.total - tx.refunded) * 100) / 100;
  const value = Math.round(Number(amount) * 100) / 100;
  if (!(value > 0) || value > left) return { error: `Enter an amount up to ${left.toFixed(2)}.` };
  try {
    if (tx.provider === "stripe") await refundStripe(tx, value, Boolean(endPlan), s.user.id);
    else await refundRazorpay(tx, value, Boolean(endPlan), s.user.id);
  } catch (error) {
    console.error("[billing] refund", error);
    return { error: `The refund failed: ${(error as Error).message}` };
  }
  const ctx = { ...(await actorContext(s.user)), organizationId: null };
  await mutate((d) => {
    recordAudit(d, ctx, {
      action: "billing.refunded", entityType: "organization", entityId: tx.organizationId, organizationId: tx.organizationId,
      newValue: { invoice: tx.invoiceNumber, amount: value, currency: tx.currency, endPlan: Boolean(endPlan) }, metadata: { provider: tx.provider, transaction: tx.id },
    });
  });
  revalidatePath("/admin/transactions");
  return { ok: true, message: `Refunded ${value.toFixed(2)} ${tx.currency}.` };
}
