"use server";

import { revalidatePath } from "next/cache";
import { requireOrgSession } from "@/lib/auth/session";
import { getTr } from "@/lib/i18n/server";
import { ServiceError } from "@/lib/services/certificates";
import {
  cancelScheduledBulkJob,
  cancelScheduledCertificate,
  createRecurringSchedule,
  rescheduleCertificate,
  setScheduleStatus,
} from "@/lib/services/scheduled-issuance";
import type { ActionState } from "@/components/ui/client";

function parsePositiveInt(raw: string, label: string): number {
  const n = Number(raw);
  if (!Number.isFinite(n) || !Number.isInteger(n) || n < 1) {
    throw new ServiceError(`${label} must be a whole number of at least 1.`);
  }
  return n;
}

export async function createRecurringScheduleAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const { user, org } = await requireOrgSession("certificates.issue");
  const tr = await getTr();
  const ctx = { user, organizationId: org.id, client: null };
  try {
    const intervalRaw = String(fd.get("intervalCount") ?? "1").trim();
    const expiryRaw = String(fd.get("expiryMonths") ?? "").trim();
    const intervalCount = parsePositiveInt(intervalRaw || "1", "Repeat interval");
    const expiryMonths = expiryRaw ? parsePositiveInt(expiryRaw, "Expiry offset") : null;
    await createRecurringSchedule(ctx, org.id, {
      groupId: String(fd.get("groupId") ?? ""),
      templateId: String(fd.get("templateId") ?? ""),
      title: String(fd.get("title") ?? "").trim(),
      description: String(fd.get("description") ?? "").trim(),
      type: String(fd.get("type") ?? "custom"),
      issuerName: String(fd.get("issuerName") ?? org.name).trim(),
      issuerDesignation: String(fd.get("issuerDesignation") ?? "").trim(),
      sendEmail: fd.get("sendEmail") === "on",
      intervalUnit: fd.get("intervalUnit") === "years" ? "years" : "months",
      intervalCount,
      expiryMonths,
      firstRunAt: String(fd.get("firstRunAt") ?? ""),
      timeZone: String(fd.get("timeZone") ?? "UTC"),
    });
    revalidatePath("/app/scheduled");
    return { ok: true, message: tr("Recurring schedule created.") };
  } catch (e) {
    return { ok: false, error: e instanceof ServiceError ? tr(e.message) : tr("Could not create schedule.") };
  }
}

export async function setScheduleStatusAction(
  scheduleId: string,
  status: "active" | "paused" | "canceled",
): Promise<{ error?: string }> {
  const { user, org } = await requireOrgSession("certificates.issue");
  const tr = await getTr();
  try {
    await setScheduleStatus({ user, organizationId: org.id, client: null }, org.id, scheduleId, status);
    revalidatePath("/app/scheduled");
    return {};
  } catch (e) {
    return { error: e instanceof ServiceError ? tr(e.message) : tr("Action failed.") };
  }
}

export async function cancelScheduledCertAction(certId: string): Promise<{ error?: string }> {
  const { user, org } = await requireOrgSession("certificates.issue");
  const tr = await getTr();
  try {
    await cancelScheduledCertificate({ user, organizationId: org.id, client: null }, org.id, certId);
    revalidatePath("/app/scheduled");
    revalidatePath("/app/certificates");
    return {};
  } catch (e) {
    return { error: e instanceof ServiceError ? tr(e.message) : tr("Could not cancel.") };
  }
}

export async function rescheduleCertAction(certId: string, scheduledFor: string, timeZone: string): Promise<{ error?: string }> {
  const { user, org } = await requireOrgSession("certificates.issue");
  const tr = await getTr();
  try {
    await rescheduleCertificate({ user, organizationId: org.id, client: null }, org.id, certId, scheduledFor, timeZone);
    revalidatePath("/app/scheduled");
    return {};
  } catch (e) {
    return { error: e instanceof ServiceError ? tr(e.message) : tr("Could not reschedule.") };
  }
}

export async function cancelScheduledBatchAction(jobId: string): Promise<{ error?: string }> {
  const { user, org } = await requireOrgSession("certificates.issue");
  const tr = await getTr();
  try {
    await cancelScheduledBulkJob({ user, organizationId: org.id, client: null }, org.id, jobId);
    revalidatePath("/app/scheduled");
    revalidatePath("/app/certificates");
    return {};
  } catch (e) {
    return { error: e instanceof ServiceError ? tr(e.message) : tr("Could not cancel batch.") };
  }
}
