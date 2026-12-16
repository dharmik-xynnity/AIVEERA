import { newId } from "@/lib/crypto";
import { sqlQuery, sqlTransaction } from "@/lib/db/postgres";
import { invalidateDb, mutate } from "@/lib/db/store";
import { recordAudit, type ActorContext } from "@/lib/services/audit";

export class RestoreError extends Error {}

export const DELETED_ITEM_TYPES = [
  { table: "organizations", label: "Organizations" },
  { table: "users", label: "Users" },
  { table: "memberships", label: "Memberships" },
  { table: "certificates", label: "Certificates" },
  { table: "certificate_templates", label: "Templates" },
  { table: "platform_templates", label: "Library templates" },
  { table: "recipients", label: "Recipients" },
  { table: "recipient_groups", label: "Groups" },
  { table: "coupons", label: "Coupons" },
  { table: "webhooks", label: "Webhooks" },
  { table: "api_keys", label: "API keys" },
  { table: "payment_providers", label: "Payment providers" },
  { table: "ai_providers", label: "AI providers" },
  { table: "plans", label: "Plans" },
  { table: "email_templates", label: "Email templates" },
  { table: "categories", label: "Categories" },
  { table: "countries", label: "Countries" },
  { table: "fraud_reports", label: "Fraud reports" },
] as const;

export type DeletedItemTable = (typeof DELETED_ITEM_TYPES)[number]["table"];
const ALLOWED_TABLES = new Set<string>(DELETED_ITEM_TYPES.map((t) => t.table));

export interface DeletedItemRow {
  table: DeletedItemTable;
  typeLabel: string;
  id: string;
  title: string;
  detail: string;
  organizationId: string | null;
  organizationName: string | null;
  deletedAt: string;
}

const TABLE_QUERIES: Record<DeletedItemTable, string> = {
  organizations: "SELECT id, name AS title, org_code AS detail, id AS organization_id, deleted_at FROM organizations WHERE deleted_at IS NOT NULL AND is_deleted = false",
  users: "SELECT id, name AS title, email AS detail, organization_id, deleted_at FROM users WHERE deleted_at IS NOT NULL AND is_deleted = false",
  memberships: "SELECT id, role AS title, status AS detail, organization_id, deleted_at FROM memberships WHERE deleted_at IS NOT NULL AND is_deleted = false",
  certificates: "SELECT id, title, certificate_number AS detail, organization_id, deleted_at FROM certificates WHERE deleted_at IS NOT NULL AND is_deleted = false",
  certificate_templates: "SELECT id, name AS title, type AS detail, organization_id, deleted_at FROM certificate_templates WHERE deleted_at IS NOT NULL AND is_deleted = false",
  platform_templates: "SELECT id, name AS title, category AS detail, NULL::text AS organization_id, deleted_at FROM platform_templates WHERE deleted_at IS NOT NULL AND is_deleted = false",
  recipients: "SELECT id, name AS title, COALESCE(email, external_id, '') AS detail, organization_id, deleted_at FROM recipients WHERE deleted_at IS NOT NULL AND is_deleted = false",
  recipient_groups: "SELECT id, name AS title, description AS detail, organization_id, deleted_at FROM recipient_groups WHERE deleted_at IS NOT NULL AND is_deleted = false",
  coupons: "SELECT id, code AS title, description AS detail, NULL::text AS organization_id, deleted_at FROM coupons WHERE deleted_at IS NOT NULL AND is_deleted = false",
  webhooks: "SELECT id, url AS title, array_to_string(events, ', ') AS detail, organization_id, deleted_at FROM webhooks WHERE deleted_at IS NOT NULL AND is_deleted = false",
  api_keys: "SELECT id, name AS title, prefix AS detail, organization_id, deleted_at FROM api_keys WHERE deleted_at IS NOT NULL AND is_deleted = false",
  payment_providers: "SELECT provider AS id, provider AS title, currency AS detail, NULL::text AS organization_id, deleted_at FROM payment_providers WHERE deleted_at IS NOT NULL AND is_deleted = false",
  ai_providers: "SELECT id, name AS title, protocol AS detail, NULL::text AS organization_id, deleted_at FROM ai_providers WHERE deleted_at IS NOT NULL AND is_deleted = false",
  plans: "SELECT id, name AS title, id AS detail, NULL::text AS organization_id, deleted_at FROM plans WHERE deleted_at IS NOT NULL AND is_deleted = false",
  email_templates: "SELECT key AS id, name AS title, key AS detail, NULL::text AS organization_id, deleted_at FROM email_templates WHERE deleted_at IS NOT NULL AND is_deleted = false",
  categories: "SELECT id, name AS title, slug AS detail, NULL::text AS organization_id, deleted_at FROM categories WHERE deleted_at IS NOT NULL AND is_deleted = false",
  countries: "SELECT code AS id, name AS title, code AS detail, NULL::text AS organization_id, deleted_at FROM countries WHERE deleted_at IS NOT NULL AND is_deleted = false",
  fraud_reports: "SELECT id, certificate_number AS title, reason AS detail, NULL::text AS organization_id, deleted_at FROM fraud_reports WHERE deleted_at IS NOT NULL AND is_deleted = false",
};

const COUNT_TABLES: Record<DeletedItemTable, string> = {
  organizations: "SELECT COUNT(*)::int AS c FROM organizations WHERE deleted_at IS NOT NULL AND is_deleted = false",
  users: "SELECT COUNT(*)::int AS c FROM users WHERE deleted_at IS NOT NULL AND is_deleted = false",
  memberships: "SELECT COUNT(*)::int AS c FROM memberships WHERE deleted_at IS NOT NULL AND is_deleted = false",
  certificates: "SELECT COUNT(*)::int AS c FROM certificates WHERE deleted_at IS NOT NULL AND is_deleted = false",
  certificate_templates: "SELECT COUNT(*)::int AS c FROM certificate_templates WHERE deleted_at IS NOT NULL AND is_deleted = false",
  platform_templates: "SELECT COUNT(*)::int AS c FROM platform_templates WHERE deleted_at IS NOT NULL AND is_deleted = false",
  recipients: "SELECT COUNT(*)::int AS c FROM recipients WHERE deleted_at IS NOT NULL AND is_deleted = false",
  recipient_groups: "SELECT COUNT(*)::int AS c FROM recipient_groups WHERE deleted_at IS NOT NULL AND is_deleted = false",
  coupons: "SELECT COUNT(*)::int AS c FROM coupons WHERE deleted_at IS NOT NULL AND is_deleted = false",
  webhooks: "SELECT COUNT(*)::int AS c FROM webhooks WHERE deleted_at IS NOT NULL AND is_deleted = false",
  api_keys: "SELECT COUNT(*)::int AS c FROM api_keys WHERE deleted_at IS NOT NULL AND is_deleted = false",
  payment_providers: "SELECT COUNT(*)::int AS c FROM payment_providers WHERE deleted_at IS NOT NULL AND is_deleted = false",
  ai_providers: "SELECT COUNT(*)::int AS c FROM ai_providers WHERE deleted_at IS NOT NULL AND is_deleted = false",
  plans: "SELECT COUNT(*)::int AS c FROM plans WHERE deleted_at IS NOT NULL AND is_deleted = false",
  email_templates: "SELECT COUNT(*)::int AS c FROM email_templates WHERE deleted_at IS NOT NULL AND is_deleted = false",
  categories: "SELECT COUNT(*)::int AS c FROM categories WHERE deleted_at IS NOT NULL AND is_deleted = false",
  countries: "SELECT COUNT(*)::int AS c FROM countries WHERE deleted_at IS NOT NULL AND is_deleted = false",
  fraud_reports: "SELECT COUNT(*)::int AS c FROM fraud_reports WHERE deleted_at IS NOT NULL AND is_deleted = false",
};

export async function listDeletedItemsPage(opts?: {
  filterTable?: string;
  page?: number;
  pageSize?: number;
}): Promise<{ items: DeletedItemRow[]; total: number; totalAll: number; counts: Record<string, number>; page: number; pageSize: number }> {
  const filterTable = opts?.filterTable && ALLOWED_TABLES.has(opts.filterTable) ? opts.filterTable : undefined;
  const pageSize = Math.max(1, Math.min(100, opts?.pageSize ?? 25));
  const page = Math.max(1, opts?.page ?? 1);
  const fetchLimit = page * pageSize;

  const counts: Record<string, number> = {};
  let totalAll = 0;
  for (const t of DELETED_ITEM_TYPES) {
    const cRes = await sqlQuery<{ c: number }>(COUNT_TABLES[t.table]);
    const c = Number(cRes.rows[0]?.c ?? 0);
    counts[t.table] = c;
    totalAll += c;
  }

  const targets = filterTable ? DELETED_ITEM_TYPES.filter((t) => t.table === filterTable) : DELETED_ITEM_TYPES;
  const orgRows = (await sqlQuery<{ id: string; name: string }>("SELECT id, name FROM organizations")).rows;
  const orgName = new Map(orgRows.map((o) => [o.id, o.name]));

  const items: DeletedItemRow[] = [];
  for (const t of targets) {
    if ((counts[t.table] ?? 0) === 0) continue;
    const res = await sqlQuery<{ id: string; title: string; detail: string; organization_id: string | null; deleted_at: Date | string }>(
      `${TABLE_QUERIES[t.table]} ORDER BY deleted_at DESC LIMIT $1`,
      [fetchLimit],
    );
    for (const r of res.rows) {
      items.push({
        table: t.table,
        typeLabel: t.label,
        id: String(r.id),
        title: String(r.title ?? r.id),
        detail: String(r.detail ?? ""),
        organizationId: r.organization_id ? String(r.organization_id) : null,
        organizationName: r.organization_id ? (orgName.get(String(r.organization_id)) ?? null) : null,
        deletedAt: new Date(r.deleted_at).toISOString(),
      });
    }
  }
  items.sort((a, b) => (a.deletedAt < b.deletedAt ? 1 : -1));
  const total = filterTable ? (counts[filterTable] ?? 0) : totalAll;
  const start = (page - 1) * pageSize;
  return { items: items.slice(start, start + pageSize), total, totalAll, counts, page, pageSize };
}

export async function listDeletedItems(filterTable?: string): Promise<DeletedItemRow[]> {
  const targets = filterTable && ALLOWED_TABLES.has(filterTable)
    ? DELETED_ITEM_TYPES.filter((t) => t.table === filterTable)
    : DELETED_ITEM_TYPES;

  const orgRows = (await sqlQuery<{ id: string; name: string }>("SELECT id, name FROM organizations")).rows;
  const orgName = new Map(orgRows.map((o) => [o.id, o.name]));

  const items: DeletedItemRow[] = [];
  for (const t of targets) {
    const res = await sqlQuery<{ id: string; title: string; detail: string; organization_id: string | null; deleted_at: Date | string }>(TABLE_QUERIES[t.table]);
    for (const r of res.rows) {
      items.push({
        table: t.table,
        typeLabel: t.label,
        id: String(r.id),
        title: String(r.title ?? r.id),
        detail: String(r.detail ?? ""),
        organizationId: r.organization_id ? String(r.organization_id) : null,
        organizationName: r.organization_id ? (orgName.get(String(r.organization_id)) ?? null) : null,
        deletedAt: new Date(r.deleted_at).toISOString(),
      });
    }
  }
  return items.sort((a, b) => (a.deletedAt < b.deletedAt ? 1 : -1));
}

function isUniqueViolation(error: unknown): boolean {
  return Boolean(error && typeof error === "object" && "code" in error && (error as { code?: string }).code === "23505");
}

function pkSpec(targetTable: DeletedItemTable, id: string): { whereSql: string; params: unknown[] } {
  if (targetTable === "countries") return { whereSql: "code = $1", params: [id] };
  if (targetTable === "email_templates") return { whereSql: "key = $1", params: [id] };
  if (targetTable === "payment_providers") return { whereSql: "provider = $1", params: [id] };
  return { whereSql: "id = $1", params: [id] };
}

export async function restoreDeletedItem(table: string, id: string, actor: ActorContext): Promise<{ table: DeletedItemTable; id: string; restoredDependents: number }> {
  if (!ALLOWED_TABLES.has(table)) throw new RestoreError("Unsupported record type.");
  const targetTable = table as DeletedItemTable;
  const pk = pkSpec(targetTable, id);

  let restoredDependents = 0;
  try {
    await sqlTransaction(async (q) => {
      const existing = (await q(`SELECT *, deleted_at::text AS _deleted_at_text FROM ${targetTable} WHERE ${pk.whereSql} AND deleted_at IS NOT NULL AND is_deleted = false`, pk.params)).rows[0];
      if (!existing) throw new RestoreError("Deleted record not found or already restored.");
      const deletedAt = existing._deleted_at_text ?? existing.deleted_at;

      // Check parent/unique constraints before restoring
      if (targetTable === "organizations") {
        if ((await q("SELECT 1 FROM organizations WHERE slug = $1 AND deleted_at IS NULL AND id <> $2", [existing.slug, id])).rowCount) {
          throw new RestoreError(`Cannot restore: another active organization already uses slug "${existing.slug}".`);
        }
        if ((await q("SELECT 1 FROM organizations WHERE org_code = $1 AND deleted_at IS NULL AND id <> $2", [existing.org_code, id])).rowCount) {
          throw new RestoreError(`Cannot restore: another active organization already uses code "${existing.org_code}".`);
        }
        if (existing.custom_domain && (await q("SELECT 1 FROM organizations WHERE custom_domain = $1 AND deleted_at IS NULL AND id <> $2", [existing.custom_domain, id])).rowCount) {
          throw new RestoreError(`Cannot restore: custom domain "${existing.custom_domain}" is now used by another organization.`);
        }
      } else if (targetTable === "users") {
        if ((await q("SELECT 1 FROM users WHERE lower(email) = lower($1) AND deleted_at IS NULL AND id <> $2", [existing.email, id])).rowCount) {
          throw new RestoreError(`Cannot restore: an active user already uses email "${existing.email}".`);
        }
        if (existing.organization_id && !(await q("SELECT 1 FROM organizations WHERE id = $1 AND deleted_at IS NULL", [existing.organization_id])).rowCount) {
          throw new RestoreError("Restore the user's organization first.");
        }
      } else if (targetTable === "memberships") {
        if (!(await q("SELECT 1 FROM users WHERE id = $1 AND deleted_at IS NULL", [existing.user_id])).rowCount) {
          throw new RestoreError("Restore the user first.");
        }
        if ((await q("SELECT 1 FROM memberships WHERE user_id = $1 AND organization_id = $2 AND deleted_at IS NULL AND id <> $3", [existing.user_id, existing.organization_id, id])).rowCount) {
          throw new RestoreError("Cannot restore: an active membership already exists for this user and organization.");
        }
      } else if (targetTable === "coupons") {
        if ((await q("SELECT 1 FROM coupons WHERE code = $1 AND deleted_at IS NULL AND id <> $2", [existing.code, id])).rowCount) {
          throw new RestoreError(`Cannot restore: an active coupon already uses code "${existing.code}".`);
        }
      } else if (targetTable === "categories") {
        if ((await q("SELECT 1 FROM categories WHERE slug = $1 AND deleted_at IS NULL AND id <> $2", [existing.slug, id])).rowCount) {
          throw new RestoreError(`Cannot restore: another active category already uses slug "${existing.slug}".`);
        }
      } else if (targetTable === "countries") {
        if ((await q("SELECT 1 FROM countries WHERE name = $1 AND deleted_at IS NULL AND code <> $2", [existing.name, id])).rowCount) {
          throw new RestoreError(`Cannot restore: another active country already uses name "${existing.name}".`);
        }
      } else if (targetTable === "platform_templates" && existing.builtin_key) {
        if ((await q("SELECT 1 FROM platform_templates WHERE builtin_key = $1 AND deleted_at IS NULL AND id <> $2", [existing.builtin_key, id])).rowCount) {
          throw new RestoreError(`Cannot restore: another active library template already uses key "${existing.builtin_key}".`);
        }
      }

      if ("organization_id" in existing && existing.organization_id && targetTable !== "organizations" && targetTable !== "users") {
        if (!(await q("SELECT 1 FROM organizations WHERE id = $1 AND deleted_at IS NULL", [existing.organization_id])).rowCount) {
          throw new RestoreError("Restore the parent organization first.");
        }
      }
      if (targetTable === "certificates") {
        if (!(await q("SELECT 1 FROM recipients WHERE id = $1 AND deleted_at IS NULL", [existing.recipient_id])).rowCount) {
          throw new RestoreError("Restore the certificate's recipient first.");
        }
        if (!(await q("SELECT 1 FROM certificate_templates WHERE id = $1 AND deleted_at IS NULL", [existing.template_id])).rowCount) {
          throw new RestoreError("Restore the certificate's template first.");
        }
      }

      await q(`UPDATE ${targetTable} SET deleted_at = NULL WHERE ${pk.whereSql}`, pk.params);

      // Restore records that were deleted in the same transaction (matching microsecond deleted_at)
      if (targetTable === "organizations") {
        const orgOwned = [
          "users", "memberships", "certificate_templates", "recipients", "recipient_groups",
          "certificates", "api_keys", "webhooks", "bulk_jobs", "ai_credit_purchases", "ai_org_usage",
          "lms_integrations", "lms_courses", "lms_issuances",
        ];
        for (const child of orgOwned) {
          const r = await q(`UPDATE ${child} SET deleted_at = NULL WHERE organization_id = $1 AND deleted_at = $2 AND is_deleted = false`, [id, deletedAt]);
          restoredDependents += r.rowCount ?? 0;
        }
        const gm = await q(
          `UPDATE recipient_group_members m SET deleted_at = NULL
           FROM recipient_groups g
           WHERE m.group_id = g.id AND g.organization_id = $1 AND m.deleted_at = $2 AND m.is_deleted = false`,
          [id, deletedAt],
        );
        const gc = await q(
          `UPDATE recipient_group_children c SET deleted_at = NULL
           FROM recipient_groups g
           WHERE c.group_id = g.id AND g.organization_id = $1 AND c.deleted_at = $2 AND c.is_deleted = false`,
          [id, deletedAt],
        );
        restoredDependents += (gm.rowCount ?? 0) + (gc.rowCount ?? 0);
      } else if (targetTable === "users") {
        // Only restore memberships; keep auth_tokens deleted so old invite/reset links are never revived.
        const r = await q("UPDATE memberships SET deleted_at = NULL WHERE user_id = $1 AND deleted_at = $2 AND is_deleted = false", [id, deletedAt]);
        restoredDependents += r.rowCount ?? 0;
      } else if (targetTable === "recipient_groups") {
        const gm = await q(
          `UPDATE recipient_group_members m SET deleted_at = NULL
           FROM recipients r
           WHERE m.group_id = $1 AND m.deleted_at = $2 AND m.is_deleted = false AND m.recipient_id = r.id AND r.deleted_at IS NULL`,
          [id, deletedAt],
        );
        const gc = await q(
          `UPDATE recipient_group_children c SET deleted_at = NULL
           FROM recipient_groups cg
           WHERE c.group_id = $1 AND c.deleted_at = $2 AND c.is_deleted = false AND c.child_group_id = cg.id AND cg.deleted_at IS NULL`,
          [id, deletedAt],
        );
        restoredDependents += (gm.rowCount ?? 0) + (gc.rowCount ?? 0);
      } else if (targetTable === "recipients") {
        const gm = await q(
          `UPDATE recipient_group_members m SET deleted_at = NULL
           FROM recipient_groups g
           WHERE m.recipient_id = $1 AND m.deleted_at = $2 AND m.is_deleted = false AND m.group_id = g.id AND g.deleted_at IS NULL`,
          [id, deletedAt],
        );
        restoredDependents += gm.rowCount ?? 0;
      }
    });
  } catch (error) {
    if (error instanceof RestoreError) throw error;
    if (isUniqueViolation(error)) {
      throw new RestoreError("Cannot restore: an active record already uses a unique value (slug, email, or code) from this item.");
    }
    throw error;
  }

  invalidateDb();
  await mutate((d) => {
    recordAudit(d, { ...actor, organizationId: null }, {
      action: "system.record_restored",
      entityType: targetTable,
      entityId: id,
      metadata: { table: targetTable, restoredDependents },
    });
  });

  return { table: targetTable, id, restoredDependents };
}

/**
 * AV-44 erasure: marks an already soft-deleted organization and its records as `is_deleted = true`
 * (keeping rows in the database while removing them from the UI) and anonymizes its logs.
 */
export async function eraseDeletedOrganization(orgId: string, actor: ActorContext, typedName?: string): Promise<{ orgName: string }> {
  let orgName = "";
  await sqlTransaction(async (q) => {
    const org = (await q("SELECT id, name, org_code, deleted_at, is_deleted FROM organizations WHERE id = $1", [orgId])).rows[0];
    if (!org) throw new RestoreError("Organization not found.");
    if (!org.deleted_at || org.is_deleted) throw new RestoreError("Only an already soft-deleted organization can be erased permanently.");
    orgName = String(org.name);
    if (typedName !== undefined && typedName.trim() !== orgName.trim()) {
      throw new RestoreError("Organization name did not match.");
    }

    const certIds = (await q<{ id: string }>("SELECT id FROM certificates WHERE organization_id = $1", [orgId])).rows.map((r) => r.id);
    const orgUserRows = (await q<{ user_id: string; email: string }>(
      `SELECT u.id AS user_id, u.email FROM users u
       WHERE u.organization_id = $1 AND u.role <> 'super_admin'
         AND NOT EXISTS (SELECT 1 FROM memberships m WHERE m.user_id = u.id AND m.organization_id <> $1 AND m.deleted_at IS NULL)`,
      [orgId],
    )).rows;
    const orgUsers = orgUserRows.map((r) => r.user_id);
    const orgEmails = orgUserRows.map((r) => r.email).filter(Boolean);

    // Anonymize logs first (no PII left, including audit metadata / entity_id and error_events)
    await q(
      "UPDATE verification_logs SET organization_id = NULL, certificate_id = NULL, ip_address = '0.0.0.0', user_agent = '' WHERE organization_id = $1 OR certificate_id = ANY($2)",
      [orgId, certIds],
    );
    await q(
      "UPDATE audit_logs SET organization_id = NULL, user_id = NULL, user_name = NULL, ip_address = '0.0.0.0', user_agent = '', metadata = '{}'::jsonb, entity_id = NULL WHERE organization_id = $1 OR user_id = ANY($2)",
      [orgId, orgUsers],
    );
    const escRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const boundaryPattern = `\\y(${escRe(orgId)}|${escRe(String(org.org_code))})\\y`;
    await q(
      `DELETE FROM error_events
       WHERE message ~* $1 OR path ~* $1
          OR (array_length($2::text[], 1) > 0 AND (message ILIKE ANY($2) OR COALESCE(stack, '') ILIKE ANY($2)))`,
      [boundaryPattern, orgEmails.map((e) => `%${e}%`)],
    );

    if (certIds.length) {
      await q("UPDATE fraud_reports SET is_deleted = true, deleted_at = COALESCE(deleted_at, now()) WHERE certificate_id = ANY($1)", [certIds]);
    }

    // Mark org-owned soft-deletable records as is_deleted = true (kept in DB, hidden from UI)
    await q("UPDATE recipient_group_members SET is_deleted = true, deleted_at = COALESCE(deleted_at, now()) WHERE group_id IN (SELECT id FROM recipient_groups WHERE organization_id = $1)", [orgId]);
    await q("UPDATE recipient_group_children SET is_deleted = true, deleted_at = COALESCE(deleted_at, now()) WHERE group_id IN (SELECT id FROM recipient_groups WHERE organization_id = $1) OR child_group_id IN (SELECT id FROM recipient_groups WHERE organization_id = $1)", [orgId]);
    for (const tbl of [
      "certificates", "recipients", "recipient_groups", "certificate_templates",
      "bulk_jobs", "webhooks", "api_keys", "ai_org_usage", "ai_credit_purchases",
      "lms_issuances", "lms_courses", "lms_integrations",
      "memberships",
    ]) {
      await q(`UPDATE ${tbl} SET is_deleted = true, deleted_at = COALESCE(deleted_at, now()) WHERE organization_id = $1`, [orgId]);
    }

    if (orgUsers.length) {
      await q("UPDATE auth_tokens SET is_deleted = true, deleted_at = COALESCE(deleted_at, now()) WHERE user_id = ANY($1)", [orgUsers]);
      await q("UPDATE users SET is_deleted = true, deleted_at = COALESCE(deleted_at, now()) WHERE id = ANY($1)", [orgUsers]);
    }

    await q("UPDATE organizations SET is_deleted = true, deleted_at = COALESCE(deleted_at, now()) WHERE id = $1", [orgId]);
  });

  invalidateDb();
  await mutate((d) => {
    recordAudit(d, { ...actor, organizationId: null }, {
      action: "organization.erased",
      entityType: "organization",
      entityId: orgId,
      metadata: { gdprErasure: true, auditId: newId("aud") },
    });
  });

  return { orgName };
}
