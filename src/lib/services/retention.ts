import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { pipeline } from "node:stream/promises";
import { getDb, invalidateDb, mutate } from "@/lib/db/store";
import { recordAudit, type ActorContext } from "@/lib/services/audit";
import { sqlQuery, sqlTransaction } from "@/lib/db/postgres";
import type { PlatformSettings } from "@/lib/types";
import { purgeResolvedErrors } from "@/lib/services/monitoring";

/**
 * Data retention: removes records older than the configured number of days (Admin → Platform & security).
 * When archiving is on, removed rows are first written to data/archives/<table>-<timestamp>.jsonl.gz.
 * Run daily via POST /api/cron/retention, or from the admin settings page.
 */

const TARGETS: { table: string; column: string; days: (s: PlatformSettings) => number }[] = [
  { table: "audit_logs", column: "created_at", days: (s) => s.retentionAuditDays },
  { table: "verification_logs", column: "verified_at", days: (s) => s.retentionVerificationDays },
  { table: "emails", column: "created_at", days: (s) => s.retentionEmailDays },
  { table: "webhook_deliveries", column: "created_at", days: (s) => s.retentionWebhookDays },
];

/** FK dependency-safe order (children before parents) for purging soft-deleted rows. */
export const SOFT_DELETE_PURGE_ORDER: { table: string; guard?: string }[] = [
  { table: "recipient_group_members" },
  { table: "recipient_group_children" },
  { table: "fraud_reports" },
  { table: "lms_issuances" },
  { table: "lms_courses" },
  { table: "lms_integrations" },
  { table: "certificates", guard: "NOT EXISTS (SELECT 1 FROM certificates child WHERE (child.replaced_by_id = certificates.id OR child.replaces_id = certificates.id) AND child.deleted_at IS NOT NULL AND child.is_deleted = false)" },
  { table: "retired_certificate_numbers" },
  { table: "bulk_jobs" },
  { table: "recipients", guard: "NOT EXISTS (SELECT 1 FROM certificates c WHERE c.recipient_id = recipients.id AND c.deleted_at IS NOT NULL AND c.is_deleted = false)" },
  { table: "recipient_groups" },
  { table: "certificate_templates", guard: "NOT EXISTS (SELECT 1 FROM certificates c WHERE c.template_id = certificate_templates.id AND c.deleted_at IS NOT NULL AND c.is_deleted = false) AND NOT EXISTS (SELECT 1 FROM bulk_jobs b WHERE b.template_id = certificate_templates.id AND b.deleted_at IS NOT NULL AND b.is_deleted = false)" },
  { table: "platform_templates" },
  { table: "api_keys" },
  { table: "webhooks" },
  { table: "auth_tokens" },
  { table: "memberships" },
  { table: "ai_credit_purchases" },
  { table: "ai_org_usage" },
  { table: "ai_public_usage" },
  { table: "ai_agents" },
  { table: "ai_providers" },
  { table: "ai_credit_packs" },
  { table: "ai_model_prices" },
  { table: "coupons" },
  { table: "payment_providers" },
  { table: "categories" },
  { table: "countries" },
  { table: "email_templates" },
  { table: "users", guard: "NOT EXISTS (SELECT 1 FROM certificates c WHERE (c.created_by = users.id OR c.issued_by = users.id) AND c.deleted_at IS NOT NULL AND c.is_deleted = false) AND NOT EXISTS (SELECT 1 FROM certificate_templates t WHERE t.created_by = users.id AND t.deleted_at IS NOT NULL AND t.is_deleted = false) AND NOT EXISTS (SELECT 1 FROM bulk_jobs b WHERE b.created_by = users.id AND b.deleted_at IS NOT NULL AND b.is_deleted = false) AND NOT EXISTS (SELECT 1 FROM api_keys k WHERE k.created_by = users.id AND k.deleted_at IS NOT NULL AND k.is_deleted = false)" },
  { table: "organizations", guard: "NOT EXISTS (SELECT 1 FROM certificates c WHERE c.organization_id = organizations.id AND c.deleted_at IS NOT NULL AND c.is_deleted = false) AND NOT EXISTS (SELECT 1 FROM users u WHERE u.organization_id = organizations.id AND u.deleted_at IS NOT NULL AND u.is_deleted = false) AND NOT EXISTS (SELECT 1 FROM certificate_templates t WHERE t.organization_id = organizations.id AND t.deleted_at IS NOT NULL AND t.is_deleted = false) AND NOT EXISTS (SELECT 1 FROM recipients r WHERE r.organization_id = organizations.id AND r.deleted_at IS NOT NULL AND r.is_deleted = false)" },
  { table: "plans", guard: "NOT EXISTS (SELECT 1 FROM organizations o WHERE o.plan_id = plans.id AND o.deleted_at IS NOT NULL AND o.is_deleted = false) AND NOT EXISTS (SELECT 1 FROM platform_templates pt WHERE pt.min_plan = plans.id AND pt.deleted_at IS NOT NULL AND pt.is_deleted = false)" },
];

const BATCH = 5000;

export interface RetentionResult {
  removed: Record<string, number>;
  archives: string[];
  ranAt: string;
  errors?: Record<string, string>;
}

function archiveDir() {
  return path.resolve(process.env.AIVIRA_DATA_DIR ?? path.join(process.cwd(), "data"), "archives");
}

async function writeArchive(name: string, rows: Record<string, unknown>[], existing: { gzip: zlib.Gzip; done: Promise<void> } | null) {
  let out = existing;
  if (!out) {
    await fs.promises.mkdir(archiveDir(), { recursive: true });
    const gzip = zlib.createGzip();
    out = { gzip, done: pipeline(gzip, fs.createWriteStream(path.join(archiveDir(), name))) };
  }
  const { gzip } = out;
  const flushed = new Promise<void>((resolve, reject) => {
    gzip.write(rows.map((r) => JSON.stringify(r)).join("\n") + "\n", (error) => (error ? reject(error) : resolve()));
  });
  await Promise.race([flushed, out.done]);
  return out;
}

/** Moves one table's old rows out, a batch at a time; a batch is deleted only after it was written to the archive. */
async function purge(table: string, column: string, cutoff: string, archive: boolean, stamp: string) {
  let removed = 0;
  const name = `${table}-${stamp}.jsonl.gz`;
  let out: { gzip: zlib.Gzip; done: Promise<void> } | null = null;
  try {
    for (;;) {
      const rows = (await sqlQuery(`SELECT * FROM ${table} WHERE ${column} < $1 ORDER BY ${column}, id LIMIT ${BATCH}`, [cutoff])).rows;
      if (!rows.length) break;
      if (archive) out = await writeArchive(name, rows, out);
      const res = await sqlQuery(`DELETE FROM ${table} WHERE id = ANY($1)`, [rows.map((r) => r.id)]);
      removed += res.rowCount ?? 0;
    }
  } finally {
    if (out) {
      out.gzip.end();
      await out.done;
    }
  }
  return { removed, archive: out ? name : null };
}

/** Marks soft-deleted rows older than `cutoff` as `is_deleted = true` in FK dependency-safe order (rows stay in DB, so no archive copy is needed). */
export async function purgeSoftDeleted(cutoff: string, _archive: boolean, _stamp: string): Promise<{ removed: number; archives: string[]; errors: Record<string, string> }> {
  let totalRemoved = 0;
  const errors: Record<string, string> = {};

  for (const target of SOFT_DELETE_PURGE_ORDER) {
    let tableRemoved = 0;
    try {
      const where = `deleted_at IS NOT NULL AND is_deleted = false AND deleted_at < $1${target.guard ? ` AND ${target.guard}` : ""}`;
      await sqlTransaction(async (q) => {
        for (;;) {
          const res = await q(`SELECT ctid::text AS _ctid FROM ${target.table} WHERE ${where} ORDER BY deleted_at LIMIT ${BATCH}`, [cutoff]);
          if (!res.rows.length) break;
          const upd = await q(`UPDATE ${target.table} SET is_deleted = true WHERE ctid = ANY($1::tid[])`, [res.rows.map((r) => r._ctid)]);
          tableRemoved += upd.rowCount ?? 0;
        }
      });
      totalRemoved += tableRemoved;
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      errors[target.table] = msg;
      console.error(`[retention] Failed to purge soft-deleted rows from ${target.table}:`, error);
    }
  }
  if (totalRemoved > 0) invalidateDb();
  return { removed: totalRemoved, archives: [], errors };
}

export async function runRetention(actor: ActorContext | null): Promise<RetentionResult> {
  const { settings } = await getDb();
  const now = Date.now();
  const stamp = new Date(now).toISOString().replace(/[:.]/g, "-");
  const archives: string[] = [];
  const removed: Record<string, number> = { error_events: await purgeResolvedErrors() };
  let errors: Record<string, string> | undefined;
  for (const t of TARGETS) {
    const days = t.days(settings);
    const result = days > 0 ? await purge(t.table, t.column, new Date(now - days * 864e5).toISOString(), settings.retentionArchive, stamp) : { removed: 0, archive: null };
    removed[t.table] = result.removed;
    if (result.archive) archives.push(result.archive);
  }
  const deletedDays = settings.retentionDeletedDays ?? 0;
  if (deletedDays > 0) {
    const soft = await purgeSoftDeleted(new Date(now - deletedDays * 864e5).toISOString(), settings.retentionArchive, stamp);
    removed.deleted_records = soft.removed;
    archives.push(...soft.archives);
    if (Object.keys(soft.errors).length > 0) errors = soft.errors;
  } else {
    removed.deleted_records = 0;
  }
  if (actor) await mutate((d) => recordAudit(d, { ...actor, organizationId: null }, { action: "system.retention_run", entityType: "system", metadata: { removed, archives, ...(errors ? { errors } : {}) } }));
  return { removed, archives, ranAt: new Date(now).toISOString(), ...(errors ? { errors } : {}) };
}
