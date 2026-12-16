/**
 * Append-heavy tables (audit, verification, email and webhook delivery logs). They are never held in memory: rows are
 * written through the `new…` arrays of the model or directly with SQL, and read here with bounded queries.
 */
import { AI_RUN_ACTIONS } from "@/lib/ai/features";
import { SECURITY_ACTIONS, type AuditFilters } from "@/lib/services/audit-query";
import type { AuditLog, EmailMessage, VerificationLog, WebhookDelivery } from "@/lib/types";
import { sqlQuery, toAuditLog, toEmail, toVerificationLog, toWebhookDelivery } from "./postgres";

/** Builds a WHERE clause with numbered parameters. */
class Where {
  private parts: string[] = [];
  params: unknown[] = [];
  add(sql: string, ...values: unknown[]) {
    let i = 0;
    this.parts.push(sql.replace(/\?/g, () => `$${this.params.push(values[i++])}`));
    return this;
  }
  param(value: unknown) {
    return `$${this.params.push(value)}`;
  }
  get sql() {
    return this.parts.length ? `WHERE ${this.parts.join(" AND ")}` : "";
  }
}

const like = (q: string) => `%${q.replace(/[\\%_]/g, "\\$&")}%`;

// ------------------------------------------------------------------------------------------- audit
/** null = every organization (platform administrators) */
export type LogScope = string | null;

const CHANGED = "(previous_value IS NOT NULL OR new_value IS NOT NULL) AND previous_value IS DISTINCT FROM new_value";

function auditWhere(scope: LogScope, f: AuditFilters) {
  const w = new Where();
  if (scope) w.add("organization_id = ?", scope);
  if (f.org) w.add("organization_id = ?", f.org);
  if (f.category) w.add("split_part(action, '.', 1) = ?", f.category);
  if (f.actor) w.add("COALESCE(user_id, 'system') = ?", f.actor);
  if (f.entity) w.add("entity_id = ?", f.entity);
  if (f.from && !Number.isNaN(Date.parse(f.from))) w.add("created_at >= ?::date", f.from);
  if (f.to && !Number.isNaN(Date.parse(f.to))) w.add("created_at < ?::date + 1", f.to);
  if (f.security) w.add("action ~ ?", SECURITY_ACTIONS);
  if (f.changes) w.add(CHANGED);
  const q = f.q?.trim();
  if (q) {
    w.add(
      "concat_ws(' ', user_name, action, certificate_number, entity_id, entity_type, ip_address, new_value::text, previous_value::text) ILIKE ?",
      like(q),
    );
  }
  return w;
}

export async function auditLogs(scope: LogScope, f: AuditFilters = {}, opts: { limit: number; offset?: number }): Promise<AuditLog[]> {
  const w = auditWhere(scope, f);
  const res = await sqlQuery(`SELECT * FROM audit_logs ${w.sql} ORDER BY created_at DESC, id DESC LIMIT ${w.param(opts.limit)} OFFSET ${w.param(opts.offset ?? 0)}`, w.params);
  return res.rows.map(toAuditLog);
}

export async function auditSummary(scope: LogScope, f: AuditFilters) {
  const w = auditWhere(scope, f);
  const security = w.param(SECURITY_ACTIONS);
  const res = await sqlQuery(
    `SELECT count(*)::int AS total, count(*) FILTER (WHERE ${CHANGED})::int AS changed, count(*) FILTER (WHERE action ~ ${security})::int AS security,
       count(DISTINCT COALESCE(user_id, 'system'))::int AS actors FROM audit_logs ${w.sql}`, w.params);
  return res.rows[0] as { total: number; changed: number; security: number; actors: number };
}

export async function auditActionCounts(scope: LogScope, f: AuditFilters): Promise<Record<string, number>> {
  const w = auditWhere(scope, f);
  const res = await sqlQuery(`SELECT action, count(*)::int AS n FROM audit_logs ${w.sql} GROUP BY action ORDER BY n DESC`, w.params);
  return Object.fromEntries(res.rows.map((r) => [r.action, r.n]));
}

export async function auditActors(scope: LogScope): Promise<[string, string][]> {
  const w = new Where();
  if (scope) w.add("organization_id = ?", scope);
  const res = await sqlQuery(`SELECT COALESCE(user_id, 'system') AS id, max(user_name) AS name FROM audit_logs ${w.sql} GROUP BY 1 ORDER BY 2 LIMIT 500`, w.params);
  return res.rows.map((r) => [r.id, r.name ?? "System / public"]);
}

/** One event with what surrounds it: newer and older events and others about the same item. */
export async function auditEvent(scope: LogScope, id: string) {
  const w = new Where().add("id = ?", id);
  if (scope) w.add("organization_id = ?", scope);
  const found = await sqlQuery(`SELECT * FROM audit_logs ${w.sql}`, w.params);
  if (!found.rows[0]) return null;
  const log = toAuditLog(found.rows[0]);
  const around = async (op: "<" | ">", order: "DESC" | "ASC") => {
    const n = new Where().add(`(created_at, id) ${op} (SELECT created_at, id FROM audit_logs WHERE id = ?)`, id);
    if (scope) n.add("organization_id = ?", scope);
    const res = await sqlQuery(`SELECT id FROM audit_logs ${n.sql} ORDER BY created_at ${order}, id ${order} LIMIT 1`, n.params);
    return (res.rows[0]?.id as string | undefined) ?? null;
  };
  const [newer, older, related] = await Promise.all([
    around(">", "ASC"),
    around("<", "DESC"),
    log.entityId ? auditLogs(scope, { entity: log.entityId }, { limit: 9 }) : Promise.resolve([]),
  ]);
  return { log, newer, older, related: related.filter((r) => r.id !== id).slice(0, 8) };
}

/** Audit events about one certificate, newest first. */
export async function certificateTimeline(certificateId: string, number: string, limit = 30) {
  const res = await sqlQuery(
    "SELECT * FROM audit_logs WHERE entity_id = $1 OR (certificate_number = $2 AND entity_type = 'certificate') ORDER BY created_at DESC, id DESC LIMIT $3",
    [certificateId, number, limit]);
  return res.rows.map(toAuditLog);
}

/** The organization's latest activity for the notification menu (sign-ins left out). */
export async function recentActivity(orgId: string, limit = 12) {
  const res = await sqlQuery("SELECT * FROM audit_logs WHERE organization_id = $1 AND action NOT LIKE 'user.log%' ORDER BY created_at DESC, id DESC LIMIT $2", [orgId, limit]);
  return res.rows.map(toAuditLog);
}

/** Audit entries of AI runs since a date. */
export async function aiRunsSince(since: Date) {
  const res = await sqlQuery("SELECT * FROM audit_logs WHERE created_at >= $1 AND action = ANY($2) ORDER BY created_at DESC", [since.toISOString(), [...AI_RUN_ACTIONS]]);
  return res.rows.map(toAuditLog);
}

// ------------------------------------------------------------------------------------------- verifications
export async function verificationCount(scope: LogScope): Promise<number> {
  const w = new Where();
  if (scope) w.add("organization_id = ?", scope);
  const res = await sqlQuery(`SELECT count(*)::int AS n FROM verification_logs ${w.sql}`, w.params);
  return res.rows[0].n;
}

export async function recentVerifications(scope: LogScope, limit: number): Promise<VerificationLog[]> {
  const w = new Where();
  if (scope) w.add("organization_id = ?", scope);
  const res = await sqlQuery(`SELECT * FROM verification_logs ${w.sql} ORDER BY verified_at DESC, id DESC LIMIT ${w.param(limit)}`, w.params);
  return res.rows.map(toVerificationLog);
}

export async function certificateVerifications(certificateId: string, limit = 25): Promise<VerificationLog[]> {
  const res = await sqlQuery("SELECT * FROM verification_logs WHERE certificate_id = $1 ORDER BY verified_at DESC LIMIT $2", [certificateId, limit]);
  return res.rows.map(toVerificationLog);
}

export interface VerificationStats {
  total: number;
  allTime: number;
  valid: number;
  notFound: number;
  uniqueCertificates: number;
  byDay: Record<string, number>;
  byMonth: Record<string, number>;
  byHour: number[];
  byMethod: { name: string; value: number }[];
  byResult: { name: string; value: number }[];
  byDevice: { name: string; value: number }[];
  byCountry: { name: string; value: number }[];
  top: { certificateId: string; count: number }[];
}

/** Verification figures since a date (monthly and all-time figures cover everything recorded). */
export async function verificationStats(scope: LogScope, since: Date): Promise<VerificationStats> {
  const w = new Where().add("verified_at >= ?", since.toISOString());
  if (scope) w.add("organization_id = ?", scope);
  const all = new Where();
  if (scope) all.add("organization_id = ?", scope);
  const utc = "verified_at AT TIME ZONE 'UTC'";
  const group = async (column: string) => {
    const res = await sqlQuery(`SELECT ${column} AS name, count(*)::int AS value FROM verification_logs ${w.sql} GROUP BY 1 ORDER BY 2 DESC LIMIT 50`, w.params);
    return res.rows.map((r) => ({ name: String(r.name), value: Number(r.value) }));
  };
  const [totals, allTime, days, months, hours, byMethod, byResult, byDevice, byCountry, top] = await Promise.all([
    sqlQuery(`SELECT count(*)::int AS total, count(*) FILTER (WHERE result = 'valid')::int AS valid, count(*) FILTER (WHERE result = 'not_found')::int AS not_found,
      count(DISTINCT certificate_id)::int AS unique_certs FROM verification_logs ${w.sql}`, w.params),
    sqlQuery(`SELECT count(*)::int AS n FROM verification_logs ${all.sql}`, all.params),
    sqlQuery(`SELECT to_char(${utc}, 'YYYY-MM-DD') AS d, count(*)::int AS n FROM verification_logs ${w.sql} GROUP BY 1`, w.params),
    sqlQuery(`SELECT to_char(${utc}, 'YYYY-MM') AS m, count(*)::int AS n FROM verification_logs ${all.sql} GROUP BY 1`, all.params),
    sqlQuery(`SELECT extract(hour FROM ${utc})::int AS h, count(*)::int AS n FROM verification_logs ${w.sql} GROUP BY 1`, w.params),
    group("method"), group("result"), group("device"), group("country"),
    sqlQuery(`SELECT certificate_id, count(*)::int AS n FROM verification_logs ${w.sql} AND certificate_id IS NOT NULL GROUP BY 1 ORDER BY 2 DESC LIMIT 8`, w.params),
  ]);
  const t = totals.rows[0];
  const byHour = Array.from({ length: 24 }, () => 0);
  for (const r of hours.rows) byHour[r.h] = r.n;
  return {
    total: t.total, allTime: allTime.rows[0].n, valid: t.valid, notFound: t.not_found, uniqueCertificates: t.unique_certs, byHour,
    byDay: Object.fromEntries(days.rows.map((r) => [r.d, r.n])), byMonth: Object.fromEntries(months.rows.map((r) => [r.m, r.n])),
    byMethod, byResult, byDevice, byCountry, top: top.rows.map((r) => ({ certificateId: r.certificate_id, count: r.n })),
  };
}

/** Logs a lookup and counts it on the certificate (no working-set write: lookups are the most frequent request). */
export async function recordVerification(v: VerificationLog) {
  await sqlQuery(
    `WITH entry AS (
       INSERT INTO verification_logs (id, certificate_id, certificate_number, organization_id, method, result, verified_at, ip_address, user_agent, device, country)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11))
     UPDATE certificates SET verification_count = verification_count + 1, last_verified_at = $7 WHERE id = $2`,
    [v.id, v.certificateId, v.certificateNumber, v.organizationId, v.method, v.result, v.verifiedAt, v.ipAddress, v.userAgent, v.device, v.country]);
}

/** Failed lookups from one (anonymized) address in the last ten minutes. */
export async function recentMisses(ip: string): Promise<number> {
  const res = await sqlQuery("SELECT count(*)::int AS n FROM verification_logs WHERE verified_at > now() - interval '10 minutes' AND ip_address = $1 AND result = 'not_found'", [ip]);
  return res.rows[0].n;
}

/** Networks with unusual lookup volume (likely enumeration attempts). */
export async function suspiciousActivity(notFoundThreshold: number, hours = 72) {
  const res = await sqlQuery(
    `SELECT ip_address AS ip, count(*)::int AS total, count(*) FILTER (WHERE result = 'not_found')::int AS not_found, max(verified_at) AS last,
       (array_agg(user_agent ORDER BY verified_at DESC))[1] AS ua, (array_agg(country ORDER BY verified_at DESC))[1] AS country
     FROM verification_logs WHERE verified_at > now() - make_interval(hours => $1) GROUP BY 1
     HAVING count(*) FILTER (WHERE result = 'not_found') >= $2 OR count(*) > 200 ORDER BY not_found DESC LIMIT 100`, [hours, notFoundThreshold]);
  return res.rows.map((r) => ({ ip: String(r.ip), total: r.total as number, notFound: r.not_found as number, last: new Date(r.last).toISOString(), ua: String(r.ua), country: String(r.country) }));
}

/** Lookups of one certificate number in the last 30 days (fraud triage). */
export async function lookupsOf(number: string) {
  const res = await sqlQuery(
    `SELECT method, count(*)::int AS n, count(*) FILTER (WHERE result = 'not_found')::int AS not_found
     FROM verification_logs WHERE certificate_number = $1 AND verified_at > now() - interval '30 days' GROUP BY 1`, [number]);
  const networks = await sqlQuery("SELECT count(DISTINCT ip_address)::int AS n FROM verification_logs WHERE certificate_number = $1 AND verified_at > now() - interval '30 days'", [number]);
  return {
    total: res.rows.reduce((s, r) => s + r.n, 0),
    notFound: res.rows.reduce((s, r) => s + r.not_found, 0),
    distinctNetworks: networks.rows[0].n as number,
    byMethod: Object.fromEntries(res.rows.map((r) => [r.method, r.n])),
  };
}

// ------------------------------------------------------------------------------------------- emails
export async function emailLog(opts: { orgId?: string; to?: string; limit: number; offset?: number }): Promise<EmailMessage[]> {
  const w = new Where();
  if (opts.orgId) w.add("organization_id = ?", opts.orgId);
  if (opts.to) w.add("lower(to_address) = lower(?)", opts.to);
  const res = await sqlQuery(`SELECT * FROM emails ${w.sql} ORDER BY created_at DESC, id DESC LIMIT ${w.param(opts.limit)} OFFSET ${w.param(opts.offset ?? 0)}`, w.params);
  return res.rows.map(toEmail);
}

export async function emailById(id: string): Promise<EmailMessage | null> {
  const res = await sqlQuery("SELECT * FROM emails WHERE id = $1", [id]);
  return res.rows[0] ? toEmail(res.rows[0]) : null;
}

export async function emailCount(): Promise<number> {
  return (await sqlQuery("SELECT count(*)::int AS n FROM emails")).rows[0].n;
}

/** Marks messages of an organization as bounced; returns how many changed. */
export async function markBounced(orgId: string, match: { id?: string; email?: string }, reason: string) {
  const res = await sqlQuery(
    `UPDATE emails SET status = 'bounced', error = COALESCE(error, $4)
     WHERE organization_id = $1 AND status <> 'bounced' AND (($2::text IS NOT NULL AND id = $2) OR ($2::text IS NULL AND lower(to_address) = lower($3)))`,
    [orgId, match.id ?? null, match.email ?? null, reason]);
  return res.rowCount ?? 0;
}

export async function setEmailFailure(id: string, status: "failed" | "bounced", error: string) {
  await sqlQuery("UPDATE emails SET status = $2, error = $3 WHERE id = $1", [id, status, error.slice(0, 2000)]);
}

// ------------------------------------------------------------------------------------------- webhook deliveries
export async function recentDeliveries(orgId: string, limit = 10): Promise<WebhookDelivery[]> {
  const res = await sqlQuery("SELECT * FROM webhook_deliveries WHERE organization_id = $1 ORDER BY created_at DESC LIMIT $2", [orgId, limit]);
  return res.rows.map(toWebhookDelivery);
}

export async function deliveryById(orgId: string, id: string): Promise<WebhookDelivery | null> {
  const res = await sqlQuery("SELECT * FROM webhook_deliveries WHERE id = $1 AND organization_id = $2", [id, orgId]);
  return res.rows[0] ? toWebhookDelivery(res.rows[0]) : null;
}

/** Takes due retries; each is hidden from other servers for five minutes while this one sends it. */
export async function claimDueDeliveries(limit: number): Promise<WebhookDelivery[]> {
  const res = await sqlQuery(
    `UPDATE webhook_deliveries SET next_retry_at = now() + interval '5 minutes'
     WHERE id IN (SELECT id FROM webhook_deliveries WHERE NOT success AND payload <> '' AND next_retry_at <= now()
                   AND webhook_id IN (SELECT id FROM webhooks WHERE deleted_at IS NULL) ORDER BY next_retry_at LIMIT $1 FOR UPDATE SKIP LOCKED)
     RETURNING *`, [limit]);
  return res.rows.map(toWebhookDelivery);
}

export async function saveDelivery(d: WebhookDelivery) {
  await sqlQuery(
    `INSERT INTO webhook_deliveries (id, webhook_id, organization_id, event, status_code, success, duration_ms, error, payload, attempt, next_retry_at, created_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
     ON CONFLICT (id) DO UPDATE SET status_code = EXCLUDED.status_code, success = EXCLUDED.success, duration_ms = EXCLUDED.duration_ms, error = EXCLUDED.error,
       payload = EXCLUDED.payload, attempt = EXCLUDED.attempt, next_retry_at = EXCLUDED.next_retry_at`,
    [d.id, d.webhookId, d.organizationId, d.event, d.statusCode, d.success, d.durationMs, d.error, d.payload, d.attempt, d.nextRetryAt, d.createdAt]);
}

export async function cancelDelivery(id: string) {
  await sqlQuery("UPDATE webhook_deliveries SET next_retry_at = NULL WHERE id = $1", [id]);
}

// ------------------------------------------------------------------------------------------- organization export
export async function exportLogs(orgId: string) {
  const [v, a, e] = await Promise.all([
    sqlQuery("SELECT * FROM verification_logs WHERE organization_id = $1 ORDER BY verified_at DESC", [orgId]),
    sqlQuery("SELECT * FROM audit_logs WHERE organization_id = $1 ORDER BY created_at DESC", [orgId]),
    sqlQuery("SELECT * FROM emails WHERE organization_id = $1 ORDER BY created_at DESC", [orgId]),
  ]);
  return {
    verificationLogs: v.rows.map(toVerificationLog),
    auditLogs: a.rows.map(toAuditLog),
    emails: e.rows.map(toEmail).map(({ html: _html, ...m }) => m),
  };
}
