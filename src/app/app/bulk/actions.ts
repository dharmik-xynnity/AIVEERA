"use server";

import { assertOrgPermission } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/rbac";
import { getDb } from "@/lib/db/store";
import { actorContext } from "@/lib/services/audit";
import { startBulkJob, validateRows, type BulkDefaults, type BulkFieldKey } from "@/lib/services/bulk";
import { startScheduledBulkJob } from "@/lib/services/scheduled-issuance";
import { hasFeature, issuanceBlockReason } from "@/lib/services/plans";

interface Payload {
  rows: Record<string, string>[];
  mapping: Partial<Record<BulkFieldKey, string>>;
  defaults: BulkDefaults;
}

export async function bulkValidateAction(payload: Payload) {
  const s = await assertOrgPermission("certificates.create");
  const db = await getDb();
  if (!hasFeature(db, s.org, "bulk")) return { error: "Bulk issuance requires the Professional plan or higher." };
  if (!payload.rows.length) return { error: "The file contains no data rows." };
  if (payload.rows.length > 5000) return { error: "Maximum 5,000 rows per upload." };
  if (!payload.mapping.recipientName) return { error: "Map the Recipient name column." };
  const results = validateRows(db, s.org.id, payload.rows, payload.mapping, payload.defaults);
  return {
    results: results.map((r) => ({ row: r.row, valid: r.valid, errors: r.errors, duplicate: r.duplicate, input: r.input })),
    issueBlocked: issuanceBlockReason(db, s.org, results.filter((r) => r.valid).length),
  };
}

export async function bulkStartAction(payload: Payload & { issue: boolean; sendEmail: boolean; skipDuplicates: boolean; scheduledFor?: string | null; timeZone?: string | null }) {
  const s = await assertOrgPermission("certificates.create");
  const db = await getDb();
  if (!hasFeature(db, s.org, "bulk")) return { error: "Bulk issuance requires the Professional plan or higher." };
  if (payload.issue && !hasPermission(s.user, "certificates.issue")) return { error: "You don't have permission to issue certificates." };
  const results = validateRows(db, s.org.id, payload.rows, payload.mapping, payload.defaults);
  if (payload.issue && payload.scheduledFor) {
    try {
      const usable = results.filter((r) => r.valid && !(payload.skipDuplicates && r.duplicate));
      const job = await startScheduledBulkJob(await actorContext(s.user), s.org.id, payload.defaults.templateId, usable, {
        scheduledFor: payload.scheduledFor,
        timeZone: payload.timeZone || "UTC",
        sendEmail: payload.sendEmail && hasFeature(db, s.org, "email_delivery"),
      });
      return { jobId: job.id };
    } catch (e) {
      return { error: (e as Error).message };
    }
  }
  if (payload.issue) {
    const block = issuanceBlockReason(db, s.org, results.filter((r) => r.valid).length);
    if (block) return { error: block };
  }
  const job = await startBulkJob(await actorContext(s.user), s.org.id, payload.defaults.templateId, results, {
    issue: payload.issue,
    sendEmail: payload.sendEmail && hasFeature(db, s.org, "email_delivery"),
    skipDuplicates: payload.skipDuplicates,
  });
  return { jobId: job.id };
}
