import { z } from "zod";
import { newId } from "@/lib/crypto";
import { sqlQuery } from "@/lib/db/postgres";
import { getDb, mutate } from "@/lib/db/store";
import { recordAudit, type ActorContext } from "@/lib/services/audit";
import { billingProfile, billingSettings, buildQuote, recordTransaction, taxRates, type Transaction } from "@/lib/services/ledger";
import { providerSummary } from "@/lib/services/payments";
import { queueEmail } from "@/lib/services/mail";
import { appUrl } from "@/lib/utils";
import type { PlanId } from "@/lib/types";

export type ContractStatus = "active" | "renewal_due" | "ended";
export type ContractEndAction = "renewal" | "downgrade";

export interface EnterpriseContract {
  id: string;
  organizationId: string;
  startDate: string;
  endDate: string;
  agreedPriceUsd: number;
  billingCycle: "monthly" | "yearly";
  endAction: ContractEndAction;
  fallbackPlanId: PlanId;
  status: ContractStatus;
  notes: string;
  remindedAt: string | null;
  createdBy: string | null;
  createdAt: string;
  updatedAt: string;
}

const optionalLimit = z.preprocess(
  (v) => (v === "" || v === null || v === undefined ? null : Number(v)),
  z.number().int().min(-1).max(100_000_000).nullable(),
);

export const contractSchema = z.object({
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Enter a valid start date (YYYY-MM-DD)."),
  endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Enter a valid end date (YYYY-MM-DD)."),
  agreedPriceUsd: z.coerce.number().min(0, "Enter a non-negative price.").max(10_000_000),
  billingCycle: z.enum(["monthly", "yearly"]),
  endAction: z.enum(["renewal", "downgrade"]),
  fallbackPlanId: z.enum(["free", "professional", "business", "enterprise"]).default("free"),
  notes: z.string().trim().max(2000).default(""),
  customCertificateLimit: optionalLimit,
  customStaffLimit: optionalLimit,
  customAiCreditsMonthly: optionalLimit,
}).refine((v) => v.endDate >= v.startDate, {
  message: "End date must be on or after the start date.",
  path: ["endDate"],
});

export const manualPaymentSchema = z.object({
  amountUsd: z.coerce.number().positive("Enter an amount greater than 0.").max(10_000_000),
  paymentRef: z.string().trim().max(120).default(""),
  description: z.string().trim().min(2, "Enter a payment description.").max(200),
  currency: z.enum(["USD", "INR"]).optional(),
});

function isMissingTable(error: unknown) {
  return (error as { code?: string } | null)?.code === "42P01";
}

function toContract(r: Record<string, unknown>): EnterpriseContract {
  const dateOnly = (v: unknown) => (v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10));
  return {
    id: String(r.id),
    organizationId: String(r.organization_id),
    startDate: dateOnly(r.start_date),
    endDate: dateOnly(r.end_date),
    agreedPriceUsd: Number(r.agreed_price_usd ?? 0),
    billingCycle: (r.billing_cycle === "monthly" ? "monthly" : "yearly"),
    endAction: (r.end_action === "downgrade" ? "downgrade" : "renewal"),
    fallbackPlanId: (r.fallback_plan_id as PlanId) ?? "free",
    status: r.status as ContractStatus,
    notes: String(r.notes ?? ""),
    remindedAt: r.reminded_at ? new Date(String(r.reminded_at)).toISOString() : null,
    createdBy: r.created_by ? String(r.created_by) : null,
    createdAt: new Date(String(r.created_at)).toISOString(),
    updatedAt: new Date(String(r.updated_at)).toISOString(),
  };
}

export async function activeContractFor(orgId: string): Promise<EnterpriseContract | null> {
  try {
    const res = await sqlQuery(
      "SELECT * FROM enterprise_contracts WHERE organization_id = $1 AND deleted_at IS NULL ORDER BY created_at DESC LIMIT 1",
      [orgId],
    );
    return res.rows[0] ? toContract(res.rows[0]) : null;
  } catch (error) {
    if (isMissingTable(error)) return null;
    throw error;
  }
}

export async function saveEnterpriseContract(
  orgId: string,
  input: z.infer<typeof contractSchema>,
  ctx: ActorContext,
  userId: string,
): Promise<EnterpriseContract> {
  const existing = await activeContractFor(orgId);
  const now = new Date().toISOString();
  const isUpdate = Boolean(existing && existing.status === "active");
  const id = isUpdate ? existing!.id : newId("ctr");

  await mutate((d) => {
    const org = d.organizations.find((o) => o.id === orgId);
    if (!org) throw new Error("Organization not found.");

    const prev = {
      planId: org.planId,
      customCertificateLimit: org.customCertificateLimit ?? null,
      customStaffLimit: org.customStaffLimit ?? null,
      customAiCreditsMonthly: org.customAiCreditsMonthly ?? null,
    };

    org.planId = "enterprise";
    org.billingCycle = input.billingCycle;
    org.customCertificateLimit = input.customCertificateLimit;
    org.customStaffLimit = input.customStaffLimit;
    org.customAiCreditsMonthly = input.customAiCreditsMonthly;
    org.updatedAt = now;

    if (isUpdate) {
      d.sql.push({
        text: `UPDATE enterprise_contracts
               SET start_date = $2, end_date = $3, agreed_price_usd = $4, billing_cycle = $5,
                   end_action = $6, fallback_plan_id = $7, notes = $8, status = 'active',
                   reminded_at = CASE WHEN end_date <> $3::date THEN NULL ELSE reminded_at END,
                   updated_at = now()
               WHERE id = $1`,
        params: [
          id, input.startDate, input.endDate, input.agreedPriceUsd, input.billingCycle,
          input.endAction, input.fallbackPlanId, input.notes,
        ],
      });
    } else {
      d.sql.push({
        text: `INSERT INTO enterprise_contracts
               (id, organization_id, start_date, end_date, agreed_price_usd, billing_cycle, end_action, fallback_plan_id, status, notes, created_by, created_at, updated_at)
               VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'active',$9,$10,$11,$11)`,
        params: [
          id, orgId, input.startDate, input.endDate, input.agreedPriceUsd, input.billingCycle,
          input.endAction, input.fallbackPlanId, input.notes, userId, now,
        ],
      });
    }

    recordAudit(d, { ...ctx, organizationId: null }, {
      action: "organization.contract_saved",
      entityType: "organization",
      entityId: orgId,
      organizationId: orgId,
      previousValue: prev,
      newValue: {
        planId: "enterprise",
        startDate: input.startDate,
        endDate: input.endDate,
        agreedPriceUsd: input.agreedPriceUsd,
        billingCycle: input.billingCycle,
        endAction: input.endAction,
        fallbackPlanId: input.fallbackPlanId,
        customCertificateLimit: input.customCertificateLimit,
        customStaffLimit: input.customStaffLimit,
        customAiCreditsMonthly: input.customAiCreditsMonthly,
      },
    });
  });

  return {
    id,
    organizationId: orgId,
    startDate: input.startDate,
    endDate: input.endDate,
    agreedPriceUsd: input.agreedPriceUsd,
    billingCycle: input.billingCycle,
    endAction: input.endAction,
    fallbackPlanId: input.fallbackPlanId,
    status: "active",
    notes: input.notes,
    remindedAt: null,
    createdBy: existing?.createdBy ?? userId,
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
  };
}

export async function recordManualEnterprisePayment(
  orgId: string,
  input: z.infer<typeof manualPaymentSchema>,
  ctx: ActorContext,
  userId: string,
): Promise<Transaction> {
  const ref = input.paymentRef || newId("man");
  if (input.paymentRef) {
    const dup = await sqlQuery(
      "SELECT id FROM billing_transactions WHERE provider = 'manual' AND provider_ref = $1 LIMIT 1",
      [ref],
    );
    if (dup.rows.length > 0) throw new Error("A transaction with that payment reference already exists.");
  }
  const [settings, profile, contract, rzp, stp] = await Promise.all([
    billingSettings(),
    billingProfile(orgId),
    activeContractFor(orgId),
    providerSummary("razorpay"),
    providerSummary("stripe"),
  ]);
  const inrPerUsd = rzp?.inrPerUsd ?? stp?.inrPerUsd ?? null;
  const currency: Transaction["currency"] = input.currency ?? (inrPerUsd && profile?.country === "IN" ? "INR" : "USD");
  const rates = taxRates(settings, profile);
  const quote = buildQuote({
    usd: input.amountUsd,
    currency,
    inrPerUsd,
    rates,
  });

  const tx = await recordTransaction({
    organizationId: orgId,
    provider: "manual",
    providerRef: ref,
    paymentRef: input.paymentRef || null,
    kind: "plan",
    description: input.description,
    planId: "enterprise",
    cycle: contract?.billingCycle ?? "yearly",
    credits: null,
    currency: quote.currency,
    subtotal: quote.subtotal,
    discount: 0,
    taxLines: quote.taxLines,
    total: quote.total,
    createdBy: userId,
    notify: true,
  });
  if (!tx) throw new Error("A transaction with that payment reference already exists.");

  await mutate((d) => {
    recordAudit(d, { ...ctx, organizationId: null }, {
      action: "organization.manual_payment",
      entityType: "organization",
      entityId: orgId,
      organizationId: orgId,
      newValue: {
        transactionId: tx.id,
        invoiceNumber: tx.invoiceNumber,
        providerRef: tx.providerRef,
        currency: tx.currency,
        total: tx.total,
      },
    });
  });

  return tx;
}

const CONTRACT_REMINDER_DAYS = 14;

export async function sendContractReminders(now = new Date()): Promise<number> {
  const today = now.toISOString().slice(0, 10);
  const until = new Date(now.getTime() + CONTRACT_REMINDER_DAYS * 864e5).toISOString().slice(0, 10);
  let rows: Record<string, unknown>[];
  try {
    rows = (
      await sqlQuery(
        `SELECT * FROM enterprise_contracts
         WHERE status = 'active' AND deleted_at IS NULL AND reminded_at IS NULL
           AND end_date >= $1::date AND end_date <= $2::date`,
        [today, until],
      )
    ).rows;
  } catch (error) {
    if (isMissingTable(error)) return 0;
    throw error;
  }
  if (!rows.length) return 0;

  const db = await getDb();
  let sent = 0;
  for (const r of rows) {
    const c = toContract(r);
    const org = db.organizations.find((o) => o.id === c.organizationId);
    if (!org || org.planId !== "enterprise") {
      await mutate((d) => {
        d.sql.push({
          text: "UPDATE enterprise_contracts SET reminded_at = now(), updated_at = now() WHERE id = $1",
          params: [c.id],
        });
      });
      continue;
    }
    const admins = db.users.filter((u) => u.organizationId === org.id && u.role === "org_admin" && u.status === "active");
    const endActionLabel = c.endAction === "downgrade" ? `Move to ${c.fallbackPlanId} plan` : "Mark for renewal";
    await mutate((d) => {
      for (const admin of admins) {
        queueEmail(d, "enterprise_contract_reminder", admin.email, {
          name: admin.name,
          organizationName: org.name,
          endDate: c.endDate,
          endAction: endActionLabel,
          billingUrl: `${appUrl()}/app/settings/billing`,
        }, org, admin.locale);
      }
      if (d.settings.salesEmail) {
        queueEmail(d, "enterprise_contract_reminder", d.settings.salesEmail, {
          name: "Sales team",
          organizationName: org.name,
          endDate: c.endDate,
          endAction: endActionLabel,
          billingUrl: `${appUrl()}/admin/organizations/${org.id}`,
        });
      }
      d.sql.push({
        text: "UPDATE enterprise_contracts SET reminded_at = now(), updated_at = now() WHERE id = $1",
        params: [c.id],
      });
    });
    sent++;
  }
  return sent;
}

export async function endExpiredContracts(now = new Date()): Promise<number> {
  const today = now.toISOString().slice(0, 10);
  let rows: Record<string, unknown>[];
  try {
    rows = (
      await sqlQuery(
        `SELECT * FROM enterprise_contracts
         WHERE status = 'active' AND deleted_at IS NULL AND end_date < $1::date`,
        [today],
      )
    ).rows;
  } catch (error) {
    if (isMissingTable(error)) return 0;
    throw error;
  }
  if (!rows.length) return 0;

  let ended = 0;
  for (const r of rows) {
    const c = toContract(r);
    const didEnd = await mutate((d) => {
      const org = d.organizations.find((o) => o.id === c.organizationId);
      if (!org || org.planId !== "enterprise") {
        d.sql.push({
          text: "UPDATE enterprise_contracts SET status = 'ended', updated_at = now() WHERE id = $1",
          params: [c.id],
        });
        return false;
      }
      const admins = d.users.filter((u) => u.organizationId === org.id && u.role === "org_admin" && u.status === "active");
      const nextStatus: ContractStatus = c.endAction === "downgrade" ? "ended" : "renewal_due";
      let outcomeMessage = "Your Enterprise contract is now marked for renewal. Contact sales to renew.";

      if (c.endAction === "downgrade") {
        const prevPlan = org.planId;
        org.planId = c.fallbackPlanId;
        org.customCertificateLimit = null;
        org.customStaffLimit = null;
        org.customAiCreditsMonthly = null;
        org.updatedAt = new Date().toISOString();
        outcomeMessage = `Your organization has been moved to the ${c.fallbackPlanId} plan.`;
        recordAudit(d, { user: null, client: { ipAnonymized: "", userAgent: "" }, organizationId: null }, {
          action: "organization.contract_ended",
          entityType: "organization",
          entityId: org.id,
          organizationId: org.id,
          previousValue: { planId: prevPlan, contractStatus: "active" },
          newValue: { planId: c.fallbackPlanId, contractStatus: "ended" },
        });
      } else {
        recordAudit(d, { user: null, client: { ipAnonymized: "", userAgent: "" }, organizationId: null }, {
          action: "organization.contract_renewal_due",
          entityType: "organization",
          entityId: org.id,
          organizationId: org.id,
          previousValue: { contractStatus: "active" },
          newValue: { contractStatus: "renewal_due" },
        });
      }

      d.sql.push({
        text: "UPDATE enterprise_contracts SET status = $2, updated_at = now() WHERE id = $1",
        params: [c.id, nextStatus],
      });

      for (const admin of admins) {
        queueEmail(d, "enterprise_contract_ended", admin.email, {
          name: admin.name,
          organizationName: org.name,
          endDate: c.endDate,
          outcomeMessage,
          billingUrl: `${appUrl()}/app/settings/billing`,
        }, org, admin.locale);
      }
      if (d.settings.salesEmail) {
        queueEmail(d, "enterprise_contract_ended", d.settings.salesEmail, {
          name: "Sales team",
          organizationName: org.name,
          endDate: c.endDate,
          outcomeMessage,
          billingUrl: `${appUrl()}/admin/organizations/${org.id}`,
        });
      }
      return true;
    });
    if (didEnd) ended++;
  }
  return ended;
}
