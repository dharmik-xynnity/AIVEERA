import { newId } from "@/lib/crypto";
import { sqlQuery } from "@/lib/db/postgres";
import { getDb, mutate } from "@/lib/db/store";
import type { ActorContext } from "@/lib/services/audit";
import { recordAudit } from "@/lib/services/audit";
import { needsApproval, requestBatchApprovalTx, requestCertificateApprovalTx } from "@/lib/services/approvals";
import { billingAccount } from "@/lib/services/billing";
import { createCertificateTx, dispatchApprovalRequested, dispatchIssued, issueSealedTx, publicCertificatePayload, ServiceError, type CertificateInput } from "@/lib/services/certificates";
import { expandGroupRecipientIds } from "@/lib/services/groups";
import { queueEmail } from "@/lib/services/mail";
import { notifyUsersTx } from "@/lib/services/notifications";
import { getPlan, remainingQuota } from "@/lib/services/plans";
import { GRACE_DAYS } from "@/lib/services/razorpay";
import { dispatchWebhook } from "@/lib/services/webhooks";
import type { BulkJob, Certificate, Database, Organization } from "@/lib/types";
import { appUrl } from "@/lib/utils";

export interface IssuanceSchedule {
  id: string;
  organizationId: string;
  groupId: string;
  templateId: string;
  title: string;
  description: string;
  type: string;
  issuerName: string;
  issuerDesignation: string;
  sendEmail: boolean;
  intervalUnit: "months" | "years";
  intervalCount: number;
  expiryMonths: number | null;
  timezone: string;
  anchorDay: number;
  anchorTime: string;
  nextRunAt: string;
  lastRunAt: string | null;
  status: "active" | "paused" | "canceled";
  pausedReason: string | null;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

/** Validates an IANA timezone string, throwing a ServiceError if it is invalid. */
export function assertValidTimeZone(tz: string): string {
  const clean = (tz || "UTC").trim();
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: clean }).format(new Date());
    return clean;
  } catch {
    throw new ServiceError(`Invalid timezone: ${clean}`);
  }
}

function tzParts(date: Date, timeZone: string) {
  const fmt = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });
  const map: Record<string, number> = {};
  for (const p of fmt.formatToParts(date)) {
    if (p.type !== "literal") map[p.type] = Number(p.value);
  }
  return {
    year: map.year,
    month: map.month,
    day: map.day,
    hour: map.hour === 24 ? 0 : map.hour,
    minute: map.minute,
    second: map.second,
  };
}

/**
 * Converts a local wall-clock date/time (`YYYY-MM-DDTHH:mm`) in `timeZone` to a UTC Date.
 * Uses iterative offset refinement so DST transitions resolve accurately.
 */
export function localDateTimeToUtc(localStr: string, timeZone: string): Date {
  const tz = assertValidTimeZone(timeZone);
  const m = localStr.trim().match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?$/);
  if (!m) {
    const parsed = new Date(localStr);
    if (Number.isNaN(parsed.getTime())) throw new ServiceError("Invalid schedule date/time.");
    return parsed;
  }
  const [, ys, ms, ds, hs, mins, secs] = m;
  const targetUtcMs = Date.UTC(Number(ys), Number(ms) - 1, Number(ds), Number(hs), Number(mins), Number(secs ?? "0"));
  let guess = new Date(targetUtcMs);
  for (let i = 0; i < 3; i++) {
    const p = tzParts(guess, tz);
    const seenUtcMs = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
    const diff = targetUtcMs - seenUtcMs;
    if (diff === 0) break;
    guess = new Date(guess.getTime() + diff);
  }
  return guess;
}

/** Validates that a scheduled date/time is strictly in the future (does not block on plan expiry). */
export function validateFutureSchedule(localOrIso: string, timeZone: string, now = new Date()): { utcIso: string; timeZone: string; anchorDay: number; anchorTime: string } {
  const tz = assertValidTimeZone(timeZone);
  const utc = localDateTimeToUtc(localOrIso, tz);
  if (utc.getTime() <= now.getTime()) {
    throw new ServiceError("Scheduled date and time must be in the future.");
  }
  const p = tzParts(utc, tz);
  return {
    utcIso: utc.toISOString(),
    timeZone: tz,
    anchorDay: p.day,
    anchorTime: `${String(p.hour).padStart(2, "0")}:${String(p.minute).padStart(2, "0")}`,
  };
}

/** Computes the next recurrence UTC timestamp preserving `anchorDay` (month-end safe) and `anchorTime` in `timeZone`. */
export function nextRecurrenceAt(
  fromUtcIso: string,
  intervalUnit: "months" | "years",
  intervalCount: number,
  anchorDay: number,
  anchorTime: string,
  timeZone: string,
  afterNow?: Date,
): string {
  const tz = assertValidTimeZone(timeZone);
  const addMonths = intervalUnit === "years" ? intervalCount * 12 : intervalCount;
  const [hh, mm] = anchorTime.split(":");
  const stepOnce = (iso: string) => {
    const p = tzParts(new Date(iso), tz);
    const totalMonths = (p.year * 12 + (p.month - 1)) + addMonths;
    const nextYear = Math.floor(totalMonths / 12);
    const nextMonthIndex = totalMonths % 12; // 0..11
    const lastDay = new Date(Date.UTC(nextYear, nextMonthIndex + 1, 0)).getUTCDate();
    const clampedDay = Math.min(anchorDay, lastDay);
    const localStr = `${nextYear}-${String(nextMonthIndex + 1).padStart(2, "0")}-${String(clampedDay).padStart(2, "0")}T${hh.padStart(2, "0")}:${mm.padStart(2, "0")}`;
    return localDateTimeToUtc(localStr, tz).toISOString();
  };
  let next = stepOnce(fromUtcIso);
  if (afterNow) {
    const cutoff = afterNow.toISOString();
    for (let i = 0; i < 240 && next <= cutoff; i++) {
      next = stepOnce(next);
    }
  }
  return next;
}

export function addExpiryMonths(issuedAtYmd: string, months: number | null): string | null {
  if (!months || months <= 0) return null;
  const [y, m, d] = issuedAtYmd.split("-").map(Number);
  const total = (y * 12 + (m - 1)) + months;
  const ny = Math.floor(total / 12);
  const nm = total % 12;
  const lastDay = new Date(Date.UTC(ny, nm + 1, 0)).getUTCDate();
  return `${ny}-${String(nm + 1).padStart(2, "0")}-${String(Math.min(d, lastDay)).padStart(2, "0")}`;
}

/** Checks whether the organization's plan & verification status allow issuing at run time. */
export async function checkPlanActiveAtRun(db: Database, org: Organization, now = new Date()): Promise<string | null> {
  if (org.verificationStatus === "suspended") return "Organization is suspended.";
  if (org.verificationStatus === "rejected") return "Organization verification was rejected.";
  if (db.settings.requireOrgVerification && org.verificationStatus !== "verified") {
    return "Organization is pending verification.";
  }
  if (org.planId === "free") return null;
  const acct = await billingAccount(org.id);
  if (!acct) return null; // Admin-assigned plan with no billing account
  if (acct.status === "unpaid") return "Subscription payment is unpaid.";
  if (acct.currentPeriodEnd) {
    const endMs = Date.parse(acct.currentPeriodEnd);
    const graceMs = acct.provider === "razorpay" ? GRACE_DAYS * 864e5 : 0;
    if ((acct.status === "canceled" || acct.provider === "razorpay") && endMs + graceMs < now.getTime()) {
      return `Subscription plan (${getPlan(db, org).name}) expired on ${acct.currentPeriodEnd.slice(0, 10)}.`;
    }
  }
  return null;
}

function orgAdmins(db: Database, orgId: string) {
  return db.users.filter((u) =>
    u.status === "active" && (
      (u.organizationId === orgId && u.role === "org_admin") ||
      (db.memberships ?? []).some((m) => m.userId === u.id && m.organizationId === orgId && m.role === "org_admin" && m.status === "active")
    ),
  );
}

function notifyAdminsScheduleTx(
  db: Database,
  org: Organization,
  title: string,
  detail: string,
  href = "/app/scheduled",
) {
  const admins = orgAdmins(db, org.id);
  if (!admins.length) return;
  notifyUsersTx(db, admins.map((a) => a.id), {
    organizationId: org.id,
    kind: "schedule.alert",
    title,
    detail,
    href,
  });
  if (db.emailTemplates.some((t) => t.key === "certificate_issued")) {
    for (const admin of admins) {
      queueEmail(db, "certificate_issued", admin.email, {
        recipient: admin.name,
        organization: org.name,
        title,
        certificateId: "SCHEDULE",
        viewLink: `${appUrl()}${href}`,
        verifyLink: `${appUrl()}${href}`,
        downloadLink: `${appUrl()}${href}`,
      }, org);
    }
  }
}

/** Schedules a single certificate for future issuance (status = 'scheduled', unsealed). */
export async function scheduleCertificate(
  ctx: ActorContext,
  orgId: string,
  input: CertificateInput,
  opts: { scheduledFor: string; timeZone: string; sendEmail: boolean },
): Promise<Certificate> {
  const { utcIso, timeZone } = validateFutureSchedule(opts.scheduledFor, opts.timeZone);
  const cert = await mutate((db) => {
    const org = db.organizations.find((o) => o.id === orgId);
    if (!org) throw new ServiceError("Organization not found");
    const c = createCertificateTx(db, ctx, org, input, { issue: false, sendEmail: opts.sendEmail });
    c.scheduledFor = utcIso;
    c.scheduleTimezone = timeZone;
    c.scheduleSendEmail = opts.sendEmail;
    if (needsApproval(org, { bulk: false, templateId: c.templateId })) {
      requestCertificateApprovalTx(db, ctx, org, c, { sendEmail: opts.sendEmail });
    } else {
      c.status = "scheduled";
      c.updatedAt = new Date().toISOString();
      recordAudit(db, ctx, {
        action: "certificate.scheduled",
        entityType: "certificate",
        entityId: c.id,
        certificateNumber: c.certificateNumber,
        organizationId: org.id,
        newValue: { status: "scheduled", scheduledFor: utcIso, timeZone },
      });
    }
    return c;
  });
  if (cert.status === "pending_approval") dispatchApprovalRequested(orgId, cert);
  else dispatchWebhook(orgId, "certificate.scheduled", { certificateNumber: cert.certificateNumber, scheduledFor: utcIso, timeZone });
  return cert;
}

/** Schedules a bulk batch of certificates for future issuance (`status = 'scheduled'`). */
export async function startScheduledBulkJob(
  ctx: ActorContext,
  orgId: string,
  templateId: string,
  inputs: { row: number; data: CertificateInput | null }[],
  opts: { scheduledFor: string; timeZone: string; sendEmail: boolean },
): Promise<BulkJob> {
  const { utcIso, timeZone } = validateFutureSchedule(opts.scheduledFor, opts.timeZone);
  const usable = inputs.filter((r) => Boolean(r.data));
  const job: BulkJob = {
    id: newId("job"),
    organizationId: orgId,
    type: "bulk_issue",
    status: "scheduled",
    templateId,
    total: usable.length,
    processed: usable.length,
    succeeded: usable.length,
    failed: 0,
    errors: [],
    certificateIds: [],
    options: { issue: true, sendEmail: opts.sendEmail },
    scheduledFor: utcIso,
    scheduleTimezone: timeZone,
    createdBy: ctx.user?.id ?? "api",
    createdAt: new Date().toISOString(),
    completedAt: null,
  };
  let awaitingApproval = 0;
  await mutate((d) => {
    const org = d.organizations.find((o) => o.id === orgId);
    if (!org) throw new ServiceError("Organization not found");
    const requireApproval = needsApproval(org, { bulk: true, templateId });
    for (const r of usable) {
      const c = createCertificateTx(d, ctx, org, r.data!, { issue: false, sendEmail: opts.sendEmail, batchId: job.id });
      c.scheduledFor = utcIso;
      c.scheduleTimezone = timeZone;
      c.scheduleSendEmail = opts.sendEmail;
      if (requireApproval) {
        requestCertificateApprovalTx(d, ctx, org, c, { sendEmail: opts.sendEmail, batchId: job.id });
      } else {
        c.status = "scheduled";
      }
      job.certificateIds.push(c.id);
    }
    d.jobs.unshift(job);
    if (requireApproval) {
      awaitingApproval = requestBatchApprovalTx(d, ctx, org, job);
    } else {
      recordAudit(d, ctx, {
        action: "certificate.scheduled",
        entityType: "job",
        entityId: job.id,
        organizationId: orgId,
        metadata: { total: job.total, scheduledFor: utcIso, timeZone },
      });
    }
  });
  if (awaitingApproval) dispatchWebhook(orgId, "certificate.approval_requested", { batchId: job.id, certificates: awaitingApproval });
  else dispatchWebhook(orgId, "certificate.scheduled", { batchId: job.id, count: job.total, scheduledFor: utcIso, timeZone });
  return job;
}

export async function cancelScheduledCertificate(ctx: ActorContext, orgId: string, certId: string): Promise<Certificate> {
  const cert = await mutate((db) => {
    const c = db.certificates.find((x) => x.id === certId && x.organizationId === orgId);
    if (!c) throw new ServiceError("Certificate not found");
    if (c.status !== "scheduled") throw new ServiceError("Only scheduled certificates can be canceled.");
    c.status = "draft";
    c.scheduledFor = null;
    c.scheduleTimezone = null;
    c.scheduleId = null;
    c.scheduleSendEmail = true;
    c.approval = null;
    c.updatedAt = new Date().toISOString();
    recordAudit(db, ctx, {
      action: "schedule.canceled",
      entityType: "certificate",
      entityId: c.id,
      certificateNumber: c.certificateNumber,
      organizationId: orgId,
      previousValue: { status: "scheduled" },
      newValue: { status: "draft" },
    });
    return c;
  });
  dispatchWebhook(orgId, "schedule.canceled", { certificateNumber: cert.certificateNumber });
  return cert;
}

export async function rescheduleCertificate(ctx: ActorContext, orgId: string, certId: string, scheduledFor: string, timeZone: string): Promise<Certificate> {
  const { utcIso, timeZone: tz } = validateFutureSchedule(scheduledFor, timeZone);
  return mutate((db) => {
    const c = db.certificates.find((x) => x.id === certId && x.organizationId === orgId);
    if (!c) throw new ServiceError("Certificate not found");
    if (c.status !== "scheduled") throw new ServiceError("Only scheduled certificates can be rescheduled.");
    const prev = { scheduledFor: c.scheduledFor ?? null, timeZone: c.scheduleTimezone ?? null };
    c.scheduledFor = utcIso;
    c.scheduleTimezone = tz;
    c.updatedAt = new Date().toISOString();
    recordAudit(db, ctx, {
      action: "certificate.rescheduled",
      entityType: "certificate",
      entityId: c.id,
      certificateNumber: c.certificateNumber,
      organizationId: orgId,
      previousValue: prev,
      newValue: { scheduledFor: utcIso, timeZone: tz },
    });
    return c;
  });
}

export async function cancelScheduledBulkJob(ctx: ActorContext, orgId: string, jobId: string) {
  await mutate((db) => {
    const job = db.jobs.find((j) => j.id === jobId && j.organizationId === orgId);
    if (!job || job.status !== "scheduled") throw new ServiceError("Scheduled batch not found.");
    job.status = "canceled";
    job.approval = null;
    job.completedAt = new Date().toISOString();
    for (const c of db.certificates) {
      if (c.batchId === job.id && c.status === "scheduled") {
        c.status = "draft";
        c.scheduledFor = null;
        c.approval = null;
      }
    }
    recordAudit(db, ctx, { action: "schedule.canceled", entityType: "job", entityId: job.id, organizationId: orgId });
  });
  dispatchWebhook(orgId, "schedule.canceled", { batchId: jobId });
}

function toSchedule(r: Record<string, unknown>): IssuanceSchedule {
  return {
    id: String(r.id),
    organizationId: String(r.organization_id),
    groupId: String(r.group_id),
    templateId: String(r.template_id),
    title: String(r.title),
    description: String(r.description ?? ""),
    type: String(r.type),
    issuerName: String(r.issuer_name),
    issuerDesignation: String(r.issuer_designation ?? ""),
    sendEmail: Boolean(r.send_email),
    intervalUnit: r.interval_unit as "months" | "years",
    intervalCount: Number(r.interval_count),
    expiryMonths: r.expiry_months != null ? Number(r.expiry_months) : null,
    timezone: String(r.timezone),
    anchorDay: Number(r.anchor_day),
    anchorTime: String(r.anchor_time),
    nextRunAt: new Date(r.next_run_at as string | Date).toISOString(),
    lastRunAt: r.last_run_at ? new Date(r.last_run_at as string | Date).toISOString() : null,
    status: r.status as "active" | "paused" | "canceled",
    pausedReason: r.paused_reason ? String(r.paused_reason) : null,
    createdBy: String(r.created_by),
    createdAt: new Date(r.created_at as string | Date).toISOString(),
    updatedAt: new Date(r.updated_at as string | Date).toISOString(),
  };
}

export async function listSchedules(orgId: string): Promise<IssuanceSchedule[]> {
  const res = await sqlQuery(
    "SELECT * FROM issuance_schedules WHERE organization_id = $1 AND deleted_at IS NULL AND is_deleted = false ORDER BY next_run_at ASC",
    [orgId],
  );
  return res.rows.map(toSchedule);
}

export async function createRecurringSchedule(
  ctx: ActorContext,
  orgId: string,
  input: {
    groupId: string;
    templateId: string;
    title: string;
    description: string;
    type: string;
    issuerName: string;
    issuerDesignation?: string;
    sendEmail: boolean;
    intervalUnit: "months" | "years";
    intervalCount: number;
    expiryMonths?: number | null;
    firstRunAt: string;
    timeZone: string;
  },
): Promise<IssuanceSchedule> {
  const { utcIso, timeZone, anchorDay, anchorTime } = validateFutureSchedule(input.firstRunAt, input.timeZone);
  const dbCheck = await getDb();
  if (!dbCheck.recipientGroups.some((g) => g.id === input.groupId && g.organizationId === orgId)) {
    throw new ServiceError("Recipient group not found.");
  }
  if (!dbCheck.templates.some((t) => t.id === input.templateId && t.organizationId === orgId)) {
    throw new ServiceError("Template not found.");
  }
  const id = newId("sch");
  const res = await sqlQuery(
    `INSERT INTO issuance_schedules (
       id, organization_id, group_id, template_id, title, description, type, issuer_name, issuer_designation,
       send_email, interval_unit, interval_count, expiry_months, timezone, anchor_day, anchor_time, next_run_at, status, created_by
     ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,'active',$18) RETURNING *`,
    [
      id, orgId, input.groupId, input.templateId, input.title, input.description, input.type,
      input.issuerName, input.issuerDesignation ?? "", input.sendEmail, input.intervalUnit,
      Math.max(1, input.intervalCount), input.expiryMonths ?? null, timeZone, anchorDay, anchorTime, utcIso, ctx.user?.id ?? "api",
    ],
  );
  await mutate((db) => {
    recordAudit(db, ctx, {
      action: "schedule.created",
      entityType: "schedule",
      entityId: id,
      organizationId: orgId,
      newValue: { groupId: input.groupId, templateId: input.templateId, nextRunAt: utcIso, interval: `${input.intervalCount} ${input.intervalUnit}` },
    });
  });
  return toSchedule(res.rows[0]);
}

export async function setScheduleStatus(
  ctx: ActorContext,
  orgId: string,
  scheduleId: string,
  status: "active" | "paused" | "canceled",
  reason: string | null = null,
): Promise<IssuanceSchedule> {
  const existingRes = await sqlQuery(
    "SELECT * FROM issuance_schedules WHERE id = $1 AND organization_id = $2 AND deleted_at IS NULL",
    [scheduleId, orgId],
  );
  if (!existingRes.rows[0]) throw new ServiceError("Schedule not found.");
  const existing = toSchedule(existingRes.rows[0]);
  if (existing.status === "canceled") throw new ServiceError("Canceled schedules cannot be changed.");

  const nextRunAt = existing.status === "paused" && status === "active"
    ? nextRecurrenceAt(existing.nextRunAt, existing.intervalUnit, existing.intervalCount, existing.anchorDay, existing.anchorTime, existing.timezone, new Date())
    : existing.nextRunAt;

  const res = await sqlQuery(
    "UPDATE issuance_schedules SET status = $3, paused_reason = $4, next_run_at = $5, updated_at = now() WHERE id = $1 AND organization_id = $2 AND deleted_at IS NULL RETURNING *",
    [scheduleId, orgId, status, status === "active" ? null : reason, nextRunAt],
  );
  if (!res.rows[0]) throw new ServiceError("Schedule not found.");
  await mutate((db) => {
    recordAudit(db, ctx, {
      action: status === "canceled" ? "schedule.canceled" : status === "paused" ? "schedule.paused" : "schedule.resumed",
      entityType: "schedule",
      entityId: scheduleId,
      organizationId: orgId,
      previousValue: { status: existing.status, nextRunAt: existing.nextRunAt },
      newValue: { status, reason, nextRunAt },
    });
  });
  if (status === "canceled" || status === "paused") {
    dispatchWebhook(orgId, status === "canceled" ? "schedule.canceled" : "schedule.paused", { scheduleId, reason });
  }
  return toSchedule(res.rows[0]);
}

/**
 * Runs all due scheduled single certificates, scheduled bulk batches, and recurring schedules.
 * Enforces plan active + monthly quota at run time:
 * - If plan expired/inactive -> moves due items to `draft`, pauses recurring schedule, notifies org admins.
 * - If quota partial/exhausted -> issues up to remaining quota, moves extra items to `draft`, pauses recurring schedule, notifies org admins.
 */
export async function runDueScheduledIssuance(now = new Date()): Promise<{ issued: number; movedToDraft: number; schedulesRan: number }> {
  const nowIso = now.toISOString();
  let issuedTotal = 0;
  let draftTotal = 0;
  let schedulesRan = 0;

  // 1. Due scheduled bulk batches (claim + issue atomically inside mutate)
  const dbSnapshot = await getDb();
  const dueJobs = dbSnapshot.jobs.filter((j) => j.status === "scheduled" && j.scheduledFor && j.scheduledFor <= nowIso);
  for (const job of dueJobs) {
    const freshDb = await getDb();
    const org = freshDb.organizations.find((o) => o.id === job.organizationId);
    if (!org) continue;
    const planErr = await checkPlanActiveAtRun(freshDb, org, now);
    const issuedEvents: ReturnType<typeof publicCertificatePayload>[] = [];
    let awaitingApproval = 0;
    let draftMoved = 0;

    await mutate((db) => {
      const liveOrg = db.organizations.find((o) => o.id === job.organizationId);
      const liveJob = db.jobs.find((j) => j.id === job.id);
      if (!liveOrg || !liveJob || liveJob.status !== "scheduled") return;
      const certs = db.certificates.filter((c) => c.batchId === liveJob.id && c.status === "scheduled");
      if (planErr) {
        for (const c of certs) {
          c.status = "draft";
          c.scheduledFor = null;
          c.approval = null;
          draftMoved++;
        }
        liveJob.status = "completed";
        liveJob.completedAt = nowIso;
        notifyAdminsScheduleTx(db, liveOrg, "Scheduled batch moved to drafts", `${certs.length} certificate(s) moved to draft: ${planErr}`);
        recordAudit(db, { user: null, organizationId: liveOrg.id, client: null }, { action: "schedule.paused", entityType: "job", entityId: liveJob.id, organizationId: liveOrg.id, metadata: { reason: planErr, draftCount: certs.length } });
        return;
      }

      let quota = remainingQuota(db, liveOrg);
      const ctx: ActorContext = { user: { id: liveJob.createdBy, name: "Scheduler" }, organizationId: liveOrg.id, client: null };
      for (const c of certs) {
        if (quota <= 0) {
          c.status = "draft";
          c.scheduledFor = null;
          c.approval = null;
          draftMoved++;
          continue;
        }
        quota--;
        if (c.approval?.decision !== "approved" && needsApproval(liveOrg, { bulk: true, templateId: liveJob.templateId })) {
          requestCertificateApprovalTx(db, ctx, liveOrg, c, { sendEmail: c.scheduleSendEmail ?? true, batchId: liveJob.id });
        } else {
          issueSealedTx(db, ctx, liveOrg, c, c.scheduleSendEmail ?? true);
          issuedEvents.push(publicCertificatePayload(c));
          issuedTotal++;
        }
      }
      liveJob.status = "completed";
      liveJob.completedAt = nowIso;
      awaitingApproval = requestBatchApprovalTx(db, ctx, liveOrg, liveJob);
      if (draftMoved > 0) {
        notifyAdminsScheduleTx(db, liveOrg, "Monthly certificate limit reached", `${certs.length - draftMoved} scheduled certificate(s) processed; ${draftMoved} moved to draft.`);
      }
      recordAudit(db, ctx, { action: "schedule.ran", entityType: "job", entityId: liveJob.id, organizationId: liveOrg.id, metadata: { issued: certs.length - draftMoved, draftMoved } });
    });

    draftTotal += draftMoved;
    for (const p of issuedEvents) dispatchWebhook(org.id, "certificate.issued", p);
    if (awaitingApproval) dispatchWebhook(org.id, "certificate.approval_requested", { batchId: job.id, certificates: awaitingApproval });
  }

  // 2. Due scheduled single certificates (claim + issue atomically inside mutate)
  const dueSingles = (await getDb()).certificates.filter((c) => c.status === "scheduled" && !c.batchId && c.scheduledFor && c.scheduledFor <= nowIso);
  for (const cert of dueSingles) {
    const freshDb = await getDb();
    const org = freshDb.organizations.find((o) => o.id === cert.organizationId);
    if (!org) continue;
    const planErr = await checkPlanActiveAtRun(freshDb, org, now);
    const outcome = await mutate((db) => {
      let dispatched: { cert: Certificate; replaced: Certificate | null } | null = null;
      let approvalCert: Certificate | null = null;
      const liveOrg = db.organizations.find((o) => o.id === cert.organizationId);
      const liveCert = db.certificates.find((c) => c.id === cert.id);
      if (!liveOrg || !liveCert || liveCert.status !== "scheduled") return { dispatched, approvalCert };
      const quota = remainingQuota(db, liveOrg);
      const ctx: ActorContext = { user: { id: liveCert.createdBy, name: "Scheduler" }, organizationId: liveOrg.id, client: null };
      if (planErr || quota < 1) {
        const reason = planErr ?? `Monthly certificate limit reached (${getPlan(db, liveOrg).name} plan).`;
        liveCert.status = "draft";
        liveCert.scheduledFor = null;
        liveCert.approval = null;
        draftTotal++;
        notifyAdminsScheduleTx(db, liveOrg, "Scheduled certificate moved to draft", `${liveCert.certificateNumber} moved to draft: ${reason}`, `/app/certificates/${liveCert.id}`);
        recordAudit(db, ctx, { action: "schedule.paused", entityType: "certificate", entityId: liveCert.id, certificateNumber: liveCert.certificateNumber, organizationId: liveOrg.id, metadata: { reason } });
        return { dispatched, approvalCert };
      }
      if (liveCert.approval?.decision !== "approved" && needsApproval(liveOrg, { bulk: false, templateId: liveCert.templateId })) {
        requestCertificateApprovalTx(db, ctx, liveOrg, liveCert, { sendEmail: liveCert.scheduleSendEmail ?? true });
        approvalCert = liveCert;
      } else {
        const replaced = issueSealedTx(db, ctx, liveOrg, liveCert, liveCert.scheduleSendEmail ?? true);
        dispatched = { cert: liveCert, replaced };
        issuedTotal++;
      }
      return { dispatched, approvalCert };
    });

    if (outcome.dispatched) dispatchIssued(org.id, outcome.dispatched.cert, outcome.dispatched.replaced);
    if (outcome.approvalCert) dispatchApprovalRequested(org.id, outcome.approvalCert);
  }

  // 3. Reclaim stale running runs (> 15 min) and pause their schedules with admin notification
  const staleCutoff = new Date(now.getTime() - 15 * 60_000).toISOString();
  const staleRuns = await sqlQuery(
    "UPDATE issuance_schedule_runs SET status = 'failed', error_message = 'Timed out while running', completed_at = now() WHERE status = 'running' AND started_at < $1 RETURNING schedule_id, organization_id",
    [staleCutoff],
  );
  for (const row of staleRuns.rows) {
    const schId = String(row.schedule_id);
    const schOrgId = String(row.organization_id);
    await sqlQuery(
      "UPDATE issuance_schedules SET status = 'paused', paused_reason = 'Previous run timed out', updated_at = now() WHERE id = $1 AND status = 'active'",
      [schId],
    );
    await mutate((db) => {
      const liveOrg = db.organizations.find((o) => o.id === schOrgId);
      if (liveOrg) {
        notifyAdminsScheduleTx(db, liveOrg, "Recurring schedule paused", `Schedule ${schId} was paused because a previous run timed out.`);
      }
    });
    dispatchWebhook(schOrgId, "schedule.paused", { scheduleId: schId, reason: "Previous run timed out" });
  }

  const dueSchedules = (await sqlQuery(
    "SELECT * FROM issuance_schedules WHERE status = 'active' AND deleted_at IS NULL AND is_deleted = false AND next_run_at <= $1",
    [nowIso],
  )).rows.map(toSchedule);

  for (const sch of dueSchedules) {
    const runKey = `${sch.id}:${sch.nextRunAt}`;
    const runId = newId("srun");
    const dbNow = await getDb();
    const org = dbNow.organizations.find((o) => o.id === sch.organizationId);
    if (!org) continue;

    // Freeze recipient snapshot for this run (scoped to org)
    const orgGroups = dbNow.recipientGroups.filter((g) => g.organizationId === sch.organizationId);
    const memberIds = new Set(expandGroupRecipientIds(orgGroups, [sch.groupId]));
    const recipients = dbNow.recipients.filter((r) => r.organizationId === sch.organizationId && memberIds.has(r.id));
    const snapshot = recipients.map((r) => ({ id: r.id, name: r.name, email: r.email, externalId: r.externalId, program: r.program }));

    const claimedRun = await sqlQuery(
      `INSERT INTO issuance_schedule_runs (id, schedule_id, organization_id, run_key, status, recipient_snapshot)
       VALUES ($1, $2, $3, $4, 'running', $5::jsonb) ON CONFLICT (run_key) DO NOTHING RETURNING id`,
      [runId, sch.id, sch.organizationId, runKey, JSON.stringify(snapshot)],
    );
    if (!claimedRun.rowCount) continue;

    schedulesRan++;
    const planErr = await checkPlanActiveAtRun(dbNow, org, now);
    const issuedEvents: ReturnType<typeof publicCertificatePayload>[] = [];
    let runIssued = 0;
    let runDraft = 0;
    let pausedReason: string | null = planErr;

    try {
      await mutate((db) => {
        const liveOrg = db.organizations.find((o) => o.id === sch.organizationId);
        if (!liveOrg) return;
        const ctx: ActorContext = { user: { id: sch.createdBy, name: "Scheduler" }, organizationId: liveOrg.id, client: null };
        const issuedYmd = nowIso.slice(0, 10);
        const expiresAt = addExpiryMonths(issuedYmd, sch.expiryMonths);
        let quota = planErr ? 0 : remainingQuota(db, liveOrg);

        const requireApproval = !planErr && needsApproval(liveOrg, { bulk: snapshot.length > 1, templateId: sch.templateId });
        for (const r of snapshot) {
          const input: CertificateInput = {
            templateId: sch.templateId,
            recipientName: r.name,
            recipientEmail: r.email,
            recipientExternalId: r.externalId,
            title: sch.title,
            description: sch.description,
            type: sch.type,
            courseName: r.program ?? null,
            courseDuration: null,
            grade: null,
            credentialLevel: null,
            metadata: {},
            issuerName: sch.issuerName,
            issuerDesignation: sch.issuerDesignation,
            issuedAt: issuedYmd,
            expiresAt,
          };
          if (planErr || quota <= 0) {
            const c = createCertificateTx(db, ctx, liveOrg, input, { issue: false, sendEmail: sch.sendEmail });
            c.scheduleId = sch.id;
            runDraft++;
            if (!pausedReason) pausedReason = `Monthly certificate limit reached (${getPlan(db, liveOrg).name} plan).`;
            continue;
          }
          quota--;
          if (requireApproval) {
            const c = createCertificateTx(db, ctx, liveOrg, input, { issue: false, sendEmail: sch.sendEmail });
            c.scheduleId = sch.id;
            requestCertificateApprovalTx(db, ctx, liveOrg, c, { sendEmail: sch.sendEmail });
            runIssued++;
          } else {
            const c = createCertificateTx(db, ctx, liveOrg, input, { issue: true, sendEmail: sch.sendEmail });
            c.scheduleId = sch.id;
            runIssued++;
            if (c.status === "issued") issuedEvents.push(publicCertificatePayload(c));
          }
        }

        if (pausedReason) {
          notifyAdminsScheduleTx(db, liveOrg, "Recurring schedule paused", `${sch.title}: ${runIssued} issued, ${runDraft} saved as draft. Reason: ${pausedReason}`);
        }
        recordAudit(db, ctx, {
          action: pausedReason ? "schedule.paused" : "schedule.ran",
          entityType: "schedule",
          entityId: sch.id,
          organizationId: liveOrg.id,
          metadata: { runId, issued: runIssued, draft: runDraft, pausedReason },
        });
      });
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : "Recurring schedule execution failed.";
      await sqlQuery(
        "UPDATE issuance_schedule_runs SET status = 'failed', error_message = $2, completed_at = now() WHERE id = $1",
        [runId, errMsg],
      );
      await sqlQuery(
        "UPDATE issuance_schedules SET status = 'paused', paused_reason = $2, updated_at = now() WHERE id = $1",
        [sch.id, errMsg],
      );
      await mutate((db) => {
        const liveOrg = db.organizations.find((o) => o.id === sch.organizationId);
        if (liveOrg) notifyAdminsScheduleTx(db, liveOrg, "Recurring schedule failed", `${sch.title} paused due to error: ${errMsg}`);
      });
      dispatchWebhook(org.id, "schedule.paused", { scheduleId: sch.id, reason: errMsg });
      continue;
    }

    issuedTotal += runIssued;
    draftTotal += runDraft;
    const nextAt = nextRecurrenceAt(sch.nextRunAt, sch.intervalUnit, sch.intervalCount, sch.anchorDay, sch.anchorTime, sch.timezone, now);
    await sqlQuery(
      "UPDATE issuance_schedule_runs SET status = $2, issued_count = $3, draft_count = $4, error_message = $5, completed_at = now() WHERE id = $1",
      [runId, pausedReason ? "paused" : "completed", runIssued, runDraft, pausedReason],
    );
    await sqlQuery(
      "UPDATE issuance_schedules SET last_run_at = $2, next_run_at = $3, status = $4, paused_reason = $5, updated_at = now() WHERE id = $1",
      [sch.id, nowIso, nextAt, pausedReason ? "paused" : "active", pausedReason],
    );
    for (const p of issuedEvents) dispatchWebhook(org.id, "certificate.issued", p);
    dispatchWebhook(org.id, pausedReason ? "schedule.paused" : "schedule.ran", { scheduleId: sch.id, issued: runIssued, draft: runDraft, pausedReason });
  }

  return { issued: issuedTotal, movedToDraft: draftTotal, schedulesRan };
}
