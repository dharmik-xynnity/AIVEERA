/**
 * PostgreSQL persistence for the application's working set (see store.ts).
 *
 *  * loadDatabase() reads the working set once and remembers a snapshot of what it read. Log tables (audit,
 *    verification, email, webhook delivery) are not part of it: they are queried with SQL (logs.ts).
 *  * syncDatabase() refreshes rows changed by other servers, using the data_changes feed (013_multi_server.sql).
 *  * transact() runs a change under a database-wide write lock on top of the latest committed data, compares the model
 *    with the snapshot and writes only the rows that changed (INSERT … ON CONFLICT DO UPDATE / soft delete: SET deleted_at). Foreign keys are
 *    DEFERRABLE INITIALLY DEFERRED (db/postgres/002_schema.sql), so integrity is checked at COMMIT.
 *  * The schema is owned by db/postgres/*.sql (npm run db:migrate); this module never creates tables.
 */
import pg from "pg";
import { ensureDirectoryShape } from "@/lib/services/memberships";
import { DEFAULT_SETTINGS } from "@/lib/defaults";
import type {
  ApiKey, AuditLog, AuthToken, BulkJob, Category, Certificate, CertificateTemplate,
  Database, EmailMessage, EmailTemplate, FraudReport, Membership, Organization, Plan, PlatformSettings,
  AiAgent, AiCreditPack, AiCreditPurchase, AiModelPrice, AiOrgUsage, AiProvider, AiPublicUsage, Country, PlatformTemplate, PdfSigningCertificate, Recipient, RecipientGroup, Signatory, LmsCourse, LmsIntegration, LmsIssuance, SigningKey, User, VerificationLog, Webhook, WebhookDelivery,
} from "@/lib/types";

// Keep DATE columns as YYYY-MM-DD strings. node-pg otherwise builds a local Date
// and the calendar day shifts when it is converted back to ISO.
pg.types.setTypeParser(1082, (value) => value);

const connectionString = process.env.DATABASE_URL ?? "postgresql://postgres:postgres@localhost:5432/AIVIRA_DEV";

const globalPool = globalThis as typeof globalThis & { __aiveeraPool?: pg.Pool };

function pool() {
  if (!globalPool.__aiveeraPool) {
    const created = new pg.Pool({ connectionString, max: 10, idleTimeoutMillis: 30_000 });
    // an idle connection can be closed by the server (restart, failover); log it instead of crashing the process
    created.on("error", (error) => console.error("[db] idle connection error:", error.message));
    globalPool.__aiveeraPool = created;
  }
  return globalPool.__aiveeraPool;
}

function iso(value: unknown): string {
  if (value instanceof Date) return value.toISOString();
  return String(value);
}

function isoOrNull(value: unknown): string | null {
  if (value == null) return null;
  return iso(value);
}

function num(value: unknown): number {
  return typeof value === "number" ? value : Number(value);
}

function numOrNull(value: unknown): number | null {
  if (value == null || value === "") return null;
  return num(value);
}

function textArray(value: unknown): string[] {
  return Array.isArray(value) ? value.map(String) : [];
}

function intArray(value: unknown): number[] {
  return Array.isArray(value) ? value.map((item) => Number(item)) : [];
}

const dayString = (v: unknown) => (v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10));

/** Raised when the database has not been created or migrated yet. */
export class DatabaseNotReadyError extends Error {
  constructor() {
    super("The AIVEERA database schema was not found. Run `npm run db:migrate` to create it.");
    this.name = "DatabaseNotReadyError";
  }
}

/** Runs read queries one after another inside a single REPEATABLE READ transaction, so every table comes from the same snapshot. */
async function consistentRead(client: pg.PoolClient, sql: string[]) {
  await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
  try {
    const results: pg.QueryResult[] = [];
    for (const statement of sql) results.push(await client.query(statement));
    await client.query("COMMIT");
    return results;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  }
}

/** Runs a single parameterized query outside the in-memory model (for append-heavy tables such as error_events). */
export async function sqlQuery<T extends pg.QueryResultRow = pg.QueryResultRow>(text: string, params: unknown[] = []) {
  return pool().query<T>(text, params);
}

/** Runs `fn` inside a single PostgreSQL transaction (BEGIN / COMMIT / ROLLBACK). */
export async function sqlTransaction<T>(fn: (query: <R extends pg.QueryResultRow = pg.QueryResultRow>(text: string, params?: unknown[]) => Promise<pg.QueryResult<R>>) => Promise<T>): Promise<T> {
  const client = await pool().connect();
  try {
    await client.query("BEGIN");
    const result = await fn((text, params = []) => client.query(text, params));
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

const toPlan = (row: pg.QueryResultRow): Plan => ({
  id: row.id,
  name: row.name,
  description: row.description,
  priceMonthly: numOrNull(row.price_monthly),
  priceYearly: numOrNull(row.price_yearly),
  certificateLimit: num(row.certificate_limit),
  staffLimit: num(row.staff_limit),
  features: textArray(row.features) as Plan["features"],
  highlight: row.highlight,
  aiCreditsMonthly: num(row.ai_credits_monthly ?? 0),
  // before 034_plan_lifecycle.sql every plan is active, in price order
  status: row.status === "inactive" || row.status === "retired" ? row.status : "active",
  sortOrder: num(row.sort_order ?? 0),
  listed: row.listed !== false,
});
const toOrganization = (row: pg.QueryResultRow): Organization => ({
  id: row.id,
  orgCode: row.org_code,
  name: row.name,
  slug: row.slug,
  logo: row.logo,
  website: row.website ?? "",
  email: row.email ?? "",
  phone: row.phone ?? "",
  address: row.address ?? "",
  country: row.country ?? "",
  description: row.description ?? "",
  registrationNumber: row.registration_number ?? "",
  verificationStatus: row.verification_status,
  verificationNote: row.verification_note,
  planId: row.plan_id,
  billingCycle: row.billing_cycle,
  branding: row.branding,
  customDomain: row.custom_domain,
  customDomainVerified: row.custom_domain_verified,
  settings: row.settings,
  aiExtraCredits: Number(row.ai_extra_credits ?? 0),
  customCertificateLimit: row.custom_certificate_limit === null || row.custom_certificate_limit === undefined ? null : Number(row.custom_certificate_limit),
  customStaffLimit: row.custom_staff_limit === null || row.custom_staff_limit === undefined ? null : Number(row.custom_staff_limit),
  customAiCreditsMonthly: row.custom_ai_credits_monthly === null || row.custom_ai_credits_monthly === undefined ? null : Number(row.custom_ai_credits_monthly),
  createdAt: iso(row.created_at),
  updatedAt: iso(row.updated_at),
});
const toUser = (row: pg.QueryResultRow): User => ({
  id: row.id,
  name: row.name,
  email: row.email,
  passwordHash: row.password_hash,
  role: row.role,
  status: row.status,
  organizationId: row.organization_id,
  permissions: textArray(row.permissions) as User["permissions"],
  emailVerified: row.email_verified,
  mfaEnabled: row.mfa_enabled,
  mfaSecret: row.mfa_secret,
  mfaPendingSecret: row.mfa_pending_secret,
  sessionVersion: row.session_version,
  failedLogins: row.failed_logins,
  lockedUntil: isoOrNull(row.locked_until),
  lastLoginAt: isoOrNull(row.last_login_at),
  locale: row.locale ?? null,
  createdAt: iso(row.created_at),
  updatedAt: iso(row.updated_at),
});
const toMembership = (row: pg.QueryResultRow): Membership => ({
  id: row.id,
  userId: row.user_id,
  organizationId: row.organization_id,
  role: row.role === "staff" ? "staff" : "org_admin",
  status: row.status,
  permissions: textArray(row.permissions) as Membership["permissions"],
  createdAt: iso(row.created_at),
  updatedAt: iso(row.updated_at),
});
const toCategory = (row: pg.QueryResultRow): Category => ({
  id: row.id,
  name: row.name,
  slug: row.slug,
  description: row.description ?? "",
  active: row.active,
});
const toTemplate = (row: pg.QueryResultRow): CertificateTemplate => ({
  id: row.id,
  organizationId: row.organization_id,
  name: row.name,
  type: row.type,
  description: row.description ?? "",
  status: row.status,
  design: row.design,
  version: row.version,
  createdBy: row.created_by,
  createdAt: iso(row.created_at),
  updatedAt: iso(row.updated_at),
});
const toRecipient = (row: pg.QueryResultRow): Recipient => ({
  id: row.id,
  organizationId: row.organization_id,
  name: row.name,
  email: row.email,
  phone: row.phone,
  externalId: row.external_id,
  department: row.department,
  program: row.program,
  createdAt: iso(row.created_at),
  updatedAt: iso(row.updated_at),
});
const toCertificate = (row: pg.QueryResultRow): Certificate => ({
  id: row.id,
  certificateNumber: row.certificate_number,
  organizationId: row.organization_id,
  templateId: row.template_id,
  recipientId: row.recipient_id,
  recipientName: row.recipient_name,
  recipientEmail: row.recipient_email,
  recipientExternalId: row.recipient_external_id,
  title: row.title,
  description: row.description ?? "",
  type: row.type,
  courseName: row.course_name,
  courseDuration: row.course_duration,
  grade: row.grade,
  credentialLevel: row.credential_level,
  metadata: row.metadata ?? {},
  issuerName: row.issuer_name,
  issuerDesignation: row.issuer_designation ?? "",
  issuedAt: String(row.issued_at).slice(0, 10),
  expiresAt: row.expires_at ? String(row.expires_at).slice(0, 10) : null,
  status: row.status,
  design: row.design,
  certificateHash: row.certificate_hash,
  signature: row.signature,
  verificationUrl: row.verification_url,
  replacedById: row.replaced_by_id,
  replacesId: row.replaces_id,
  revokedAt: isoOrNull(row.revoked_at),
  revokedBy: row.revoked_by,
  revocationReason: row.revocation_reason,
  revocationPublic: row.revocation_public,
  suspendedReason: row.suspended_reason,
  verificationCount: row.verification_count,
  lastVerifiedAt: isoOrNull(row.last_verified_at),
  emailSentAt: isoOrNull(row.email_sent_at),
  remindersSent: intArray(row.reminders_sent),
  batchId: row.batch_id,
  createdBy: row.created_by,
  issuedBy: row.issued_by,
  issuedTimestamp: isoOrNull(row.issued_timestamp),
  statusListIndex: row.status_list_index ?? null,
  approval: row.approval ?? null,
  scheduledFor: isoOrNull(row.scheduled_for),
  scheduleTimezone: row.schedule_timezone ?? null,
  scheduleId: row.schedule_id ?? null,
  scheduleSendEmail: row.schedule_send_email ?? true,
  signatures: row.signatures ?? null,
  signing: row.signing ?? null,
  createdAt: iso(row.created_at),
  updatedAt: iso(row.updated_at),
});
export const toVerificationLog = (row: pg.QueryResultRow): VerificationLog => ({
  id: row.id,
  certificateId: row.certificate_id,
  certificateNumber: row.certificate_number,
  organizationId: row.organization_id,
  method: row.method,
  result: row.result,
  verifiedAt: iso(row.verified_at),
  ipAddress: row.ip_address,
  userAgent: row.user_agent ?? "",
  device: row.device,
  country: row.country ?? "",
});
export const toAuditLog = (row: pg.QueryResultRow): AuditLog => ({
  id: row.id,
  userId: row.user_id,
  userName: row.user_name,
  organizationId: row.organization_id,
  action: row.action,
  entityType: row.entity_type,
  entityId: row.entity_id,
  certificateNumber: row.certificate_number,
  ipAddress: row.ip_address,
  userAgent: row.user_agent,
  previousValue: row.previous_value,
  newValue: row.new_value,
  metadata: row.metadata,
  createdAt: iso(row.created_at),
});
const toApiKey = (row: pg.QueryResultRow): ApiKey => ({
  id: row.id,
  organizationId: row.organization_id,
  name: row.name,
  prefix: row.prefix,
  keyHash: row.key_hash,
  scopes: textArray(row.scopes) as ApiKey["scopes"],
  createdBy: row.created_by,
  createdAt: iso(row.created_at),
  lastUsedAt: isoOrNull(row.last_used_at),
  revokedAt: isoOrNull(row.revoked_at),
  requestCount: row.request_count,
});
const toWebhook = (row: pg.QueryResultRow): Webhook => ({
  id: row.id,
  organizationId: row.organization_id,
  url: row.url,
  events: textArray(row.events) as Webhook["events"],
  secret: row.secret,
  active: row.active,
  createdAt: iso(row.created_at),
  lastDeliveryAt: isoOrNull(row.last_delivery_at),
  failureCount: row.failure_count,
});
export const toWebhookDelivery = (row: pg.QueryResultRow): WebhookDelivery => ({
  id: row.id,
  webhookId: row.webhook_id,
  organizationId: row.organization_id,
  event: row.event,
  statusCode: row.status_code,
  success: row.success,
  durationMs: row.duration_ms,
  error: row.error,
  payload: row.payload ?? "",
  attempt: row.attempt ?? 1,
  nextRetryAt: isoOrNull(row.next_retry_at),
  createdAt: iso(row.created_at),
});
export const toEmail = (row: pg.QueryResultRow): EmailMessage => ({
  id: row.id,
  to: row.to_address,
  subject: row.subject,
  html: row.html,
  text: row.text_body,
  template: row.template,
  organizationId: row.organization_id,
  status: row.status,
  transport: row.transport,
  variant: row.variant === "B" ? "B" : row.variant === "A" ? "A" : null,
  error: row.error,
  createdAt: iso(row.created_at),
});
const toEmailTemplate = (row: pg.QueryResultRow): EmailTemplate => ({
  key: row.key,
  name: row.name,
  description: row.description ?? "",
  subject: row.subject,
  body: row.body,
  subjectB: row.subject_b,
  bodyB: row.body_b,
  variables: textArray(row.variables),
  updatedAt: iso(row.updated_at),
});
const toJob = (row: pg.QueryResultRow): BulkJob => ({
  id: row.id,
  organizationId: row.organization_id,
  type: row.type,
  status: row.status,
  templateId: row.template_id,
  total: row.total,
  processed: row.processed,
  succeeded: row.succeeded,
  failed: row.failed,
  errors: row.errors ?? [],
  certificateIds: textArray(row.certificate_ids),
  options: row.options,
  approval: row.approval ?? null,
  scheduledFor: isoOrNull(row.scheduled_for),
  scheduleTimezone: row.schedule_timezone ?? null,
  createdBy: row.created_by,
  createdAt: iso(row.created_at),
  completedAt: isoOrNull(row.completed_at),
});
const toFraudReport = (row: pg.QueryResultRow): FraudReport => ({
  id: row.id,
  certificateNumber: row.certificate_number,
  reporterName: row.reporter_name,
  reporterEmail: row.reporter_email,
  reason: row.reason,
  details: row.details ?? "",
  status: row.status,
  resolution: row.resolution,
  ipAddress: row.ip_address,
  createdAt: iso(row.created_at),
  resolvedAt: isoOrNull(row.resolved_at),
});
const toToken = (row: pg.QueryResultRow): AuthToken => ({
  id: row.id,
  type: row.type,
  userId: row.user_id,
  tokenHash: row.token_hash,
  expiresAt: iso(row.expires_at),
  usedAt: isoOrNull(row.used_at),
  createdAt: iso(row.created_at),
});
const toPlatformTemplate = (row: pg.QueryResultRow): PlatformTemplate => ({
  id: row.id,
  name: row.name,
  description: row.description ?? "",
  category: row.category,
  type: row.type,
  status: row.status,
  minPlan: row.min_plan,
  featured: row.featured,
  sortOrder: row.sort_order,
  canvas: row.canvas,
  builtinKey: row.builtin_key,
  version: row.version,
  createdBy: row.created_by,
  createdAt: iso(row.created_at),
  updatedAt: iso(row.updated_at),
  publishedAt: isoOrNull(row.published_at),
});
const toAiProvider = (row: pg.QueryResultRow): AiProvider => ({
  id: row.id,
  name: row.name,
  protocol: row.protocol,
  baseUrl: row.base_url,
  apiKeyEncrypted: row.api_key_encrypted,
  apiKeyHint: row.api_key_hint,
  defaultModel: row.default_model,
  enabled: row.enabled,
  createdAt: iso(row.created_at),
  updatedAt: iso(row.updated_at),
});
const toAiAgent = (row: pg.QueryResultRow): AiAgent => ({
  key: row.key,
  name: row.name,
  description: row.description ?? "",
  providerId: row.provider_id,
  model: row.model,
  systemPrompt: row.system_prompt,
  maxTokens: Number(row.max_tokens),
  temperature: row.temperature == null ? null : Number(row.temperature),
  reasoningEffort: row.reasoning_effort,
  creditCost: Number(row.credit_cost ?? 1),
  enabled: row.enabled,
  updatedAt: iso(row.updated_at),
});
const toAiModelPrice = (row: pg.QueryResultRow): AiModelPrice => ({
  model: row.model,
  inputPerMtok: Number(row.input_per_mtok),
  outputPerMtok: Number(row.output_per_mtok),
  updatedAt: iso(row.updated_at),
});
const toSigningKey = (row: pg.QueryResultRow): SigningKey => ({
  id: row.id, organizationId: row.organization_id, algorithm: row.algorithm, publicJwk: row.public_jwk, privateKey: row.private_key,
  status: row.status, createdAt: iso(row.created_at), retiredAt: isoOrNull(row.retired_at),
});
const toPdfSigningCertificate = (row: pg.QueryResultRow): PdfSigningCertificate => ({
  id: row.id, organizationId: row.organization_id, subject: row.subject, issuer: row.issuer, serialNumber: row.serial_number, fingerprint: row.fingerprint,
  chain: textArray(row.certificate_chain), privateKey: row.private_key, notBefore: iso(row.not_before), notAfter: iso(row.not_after), source: row.source,
  status: row.status, uploadedBy: row.uploaded_by, createdAt: iso(row.created_at), endedAt: isoOrNull(row.ended_at), reminderSentAt: isoOrNull(row.reminder_sent_at),
});
const toSignatory = (row: pg.QueryResultRow): Signatory => ({
  id: row.id, organizationId: row.organization_id, name: row.name, designation: row.designation ?? "", email: row.email, userId: row.user_id,
  signatureImage: row.signature_image, active: row.active, signLinks: Array.isArray(row.sign_links) ? row.sign_links : [], createdBy: row.created_by,
  createdAt: iso(row.created_at), updatedAt: iso(row.updated_at),
});
const toLmsIntegration = (row: pg.QueryResultRow): LmsIntegration => ({
  id: row.id, organizationId: row.organization_id, name: row.name, platform: row.platform, issuer: row.issuer ?? "", clientId: row.client_id ?? "",
  deploymentIds: textArray(row.deployment_ids), authLoginUrl: row.auth_login_url ?? "", authTokenUrl: row.auth_token_url ?? "", jwksUrl: row.jwks_url ?? "",
  toolKeyId: row.tool_key_id, toolPublicJwk: row.tool_public_jwk, toolPrivateKey: row.tool_private_key, apiBaseUrl: row.api_base_url, apiToken: row.api_token,
  apiTokenHint: row.api_token_hint, syncEnabled: row.sync_enabled, lastSyncAt: isoOrNull(row.last_sync_at), lastSyncError: row.last_sync_error, active: row.active,
  createdBy: row.created_by, createdAt: iso(row.created_at), updatedAt: iso(row.updated_at),
});
const toLmsCourse = (row: pg.QueryResultRow): LmsCourse => ({
  id: row.id, organizationId: row.organization_id, integrationId: row.integration_id, contextId: row.context_id, lmsCourseId: row.lms_course_id, title: row.title,
  templateId: row.template_id, certificateTitle: row.certificate_title, minGrade: numOrNull(row.min_grade), sendEmail: row.send_email, active: row.active,
  lastLaunchAt: isoOrNull(row.last_launch_at), lastSyncAt: isoOrNull(row.last_sync_at), syncCursor: row.sync_cursor ?? null, createdAt: iso(row.created_at), updatedAt: iso(row.updated_at),
});
const toLmsIssuance = (row: pg.QueryResultRow): LmsIssuance => ({
  id: row.id, organizationId: row.organization_id, integrationId: row.integration_id, courseId: row.course_id, lmsUserId: row.lms_user_id,
  recipientName: row.recipient_name, recipientEmail: row.recipient_email, grade: row.grade, source: row.source, status: row.status,
  certificateId: row.certificate_id, error: row.error, attempts: num(row.attempts), createdAt: iso(row.created_at), updatedAt: iso(row.updated_at),
});
const toCountry = (row: pg.QueryResultRow): Country => ({ code: row.code, name: row.name, active: row.active, updatedAt: iso(row.updated_at) });
const toAiOrgUsage = (row: pg.QueryResultRow): AiOrgUsage => ({
  day: dayString(row.day), organizationId: row.organization_id, agentKey: row.agent_key, requests: Number(row.requests), credits: Number(row.credits),
  inputTokens: Number(row.input_tokens), outputTokens: Number(row.output_tokens), costUsd: Number(row.cost_usd),
});
const toAiCreditPack = (row: pg.QueryResultRow): AiCreditPack => ({
  id: row.id, name: row.name, credits: Number(row.credits), priceUsd: Number(row.price_usd), active: row.active, sortOrder: Number(row.sort_order), updatedAt: iso(row.updated_at),
});
const toAiCreditPurchase = (row: pg.QueryResultRow): AiCreditPurchase => ({
  id: row.id, organizationId: row.organization_id, packId: row.pack_id, packName: row.pack_name, credits: Number(row.credits), priceUsd: Number(row.price_usd),
  purchasedBy: row.purchased_by, createdAt: iso(row.created_at), expiresAt: iso(row.expires_at),
});
const toAiPublicUsage = (row: pg.QueryResultRow): AiPublicUsage => ({
  day: row.day instanceof Date ? row.day.toISOString().slice(0, 10) : String(row.day).slice(0, 10),
  agentKey: row.agent_key,
  model: row.model,
  requests: Number(row.requests),
  inputTokens: Number(row.input_tokens),
  outputTokens: Number(row.output_tokens),
});

function toSettings(settingsRow: pg.QueryResultRow | undefined): PlatformSettings {
  return settingsRow ? {
          platformName: settingsRow.platform_name,
          supportEmail: settingsRow.support_email,
          salesEmail: settingsRow.sales_email ?? "sales@aiveera.io",
          allowRegistration: settingsRow.allow_registration,
          requireOrgVerification: settingsRow.require_org_verification,
          requireEmailVerification: settingsRow.require_email_verification,
          enforceMfaForPrivileged: settingsRow.enforce_mfa_for_privileged,
          sessionHours: settingsRow.session_hours,
          passwordMinLength: settingsRow.password_min_length,
          maxFailedLogins: settingsRow.max_failed_logins,
          verifyRateLimitPerMinute: settingsRow.verify_rate_limit_per_minute,
          apiRateLimitPerMinute: settingsRow.api_rate_limit_per_minute,
          notFoundThreshold: settingsRow.not_found_threshold,
          maintenanceBanner: settingsRow.maintenance_banner ?? "",
          requireMfaForPlatformAdmins: settingsRow.require_mfa_for_platform_admins ?? true,
          retentionAuditDays: Number(settingsRow.retention_audit_days ?? 1095),
          retentionVerificationDays: Number(settingsRow.retention_verification_days ?? 365),
          retentionEmailDays: Number(settingsRow.retention_email_days ?? 180),
          retentionWebhookDays: Number(settingsRow.retention_webhook_days ?? 90),
          retentionDeletedDays: Number(settingsRow.retention_deleted_days ?? 90),
          retentionArchive: settingsRow.retention_archive ?? true,
          errorAlertsEnabled: settingsRow.error_alerts_enabled ?? true,
          pdfSigningEnabled: settingsRow.pdf_signing_enabled ?? true,
          pdfTsaUrl: settingsRow.pdf_tsa_url ?? DEFAULT_TSA_URL,
        }
      : {
          platformName: "AIVEERA",
          supportEmail: "support@aiveera.io",
          salesEmail: "sales@aiveera.io",
          allowRegistration: true,
          requireOrgVerification: true,
          requireEmailVerification: true,
          enforceMfaForPrivileged: false,
          sessionHours: 12,
          passwordMinLength: 10,
          maxFailedLogins: 5,
          verifyRateLimitPerMinute: 30,
          apiRateLimitPerMinute: 120,
          notFoundThreshold: 10,
          maintenanceBanner: "",
          requireMfaForPlatformAdmins: true,
          retentionAuditDays: 1095,
          retentionVerificationDays: 365,
          retentionEmailDays: 180,
          retentionWebhookDays: 90,
          retentionDeletedDays: 90,
          retentionArchive: true,
          errorAlertsEnabled: true,
          pdfSigningEnabled: true,
          pdfTsaUrl: DEFAULT_TSA_URL,
        };
}

function toAiSettings(row: pg.QueryResultRow | undefined): Database["aiSettings"] {
  return row
    ? {
      enabled: row.enabled,
      dailyRequestsPerOrg: Number(row.daily_requests_per_org),
      publicRequestsPerHour: Number(row.public_requests_per_hour ?? 20),
      updatedAt: iso(row.updated_at),
      updatedBy: row.updated_by,
    }
    : { enabled: false, dailyRequestsPerOrg: 100, publicRequestsPerHour: 20, updatedAt: new Date().toISOString(), updatedBy: null };
}

const DEFAULT_TSA_URL = DEFAULT_SETTINGS.pdfTsaUrl;

/** Tables kept in memory and refreshed row by row (primary key: id). */
interface RowTable { table: string; get: (db: Database) => { id: string }[]; set: (db: Database, rows: never[]) => void; map: (row: pg.QueryResultRow) => { id: string } }
const rowTable = <K extends keyof Database>(table: string, prop: K, map: (row: pg.QueryResultRow) => { id: string }): RowTable =>
  ({ table, get: (db) => db[prop] as { id: string }[], set: (db, rows) => { db[prop] = rows as unknown as Database[K]; }, map });
const ROW_TABLES: RowTable[] = [
  rowTable("organizations", "organizations", toOrganization),
  rowTable("users", "users", toUser),
  rowTable("memberships", "memberships", toMembership),
  rowTable("certificate_templates", "templates", toTemplate),
  rowTable("platform_templates", "platformTemplates", toPlatformTemplate),
  rowTable("recipients", "recipients", toRecipient),
  rowTable("certificates", "certificates", toCertificate),
  rowTable("bulk_jobs", "jobs", toJob),
  rowTable("fraud_reports", "fraudReports", toFraudReport),
  rowTable("auth_tokens", "tokens", toToken),
  rowTable("api_keys", "apiKeys", toApiKey),
  rowTable("webhooks", "webhooks", toWebhook),
  rowTable("ai_credit_purchases", "aiCreditPurchases", toAiCreditPurchase),
  rowTable("credential_signing_keys", "signingKeys", toSigningKey),
  rowTable("pdf_signing_certificates", "pdfSigningCertificates", toPdfSigningCertificate),
  rowTable("signatories", "signatories", toSignatory),
  rowTable("lms_integrations", "lmsIntegrations", toLmsIntegration),
  rowTable("lms_courses", "lmsCourses", toLmsCourse),
  rowTable("lms_issuances", "lmsIssuances", toLmsIssuance),
];

/** Small tables refreshed as a whole. `tables` lists the tables whose changes trigger it. */
const WHOLE_TABLES: { tables: string[]; sql: string[]; apply: (db: Database, results: pg.QueryResult[]) => void }[] = [
  { tables: ["platform_settings"], sql: ["SELECT * FROM platform_settings LIMIT 1"], apply: (db, [r]) => { db.settings = toSettings(r.rows[0]); } },
  { tables: ["plans"], sql: ["SELECT * FROM plans WHERE deleted_at IS NULL ORDER BY sort_order, price_monthly NULLS LAST, id"], apply: (db, [r]) => { db.plans = r.rows.map(toPlan); } },
  { tables: ["categories"], sql: ["SELECT * FROM categories WHERE deleted_at IS NULL"], apply: (db, [r]) => { db.categories = r.rows.map(toCategory); } },
  { tables: ["email_templates"], sql: ["SELECT * FROM email_templates WHERE deleted_at IS NULL"], apply: (db, [r]) => { db.emailTemplates = r.rows.map(toEmailTemplate); } },
  { tables: ["retired_certificate_numbers"], sql: ["SELECT certificate_number FROM retired_certificate_numbers WHERE deleted_at IS NULL"], apply: (db, [r]) => { db.retiredNumbers = r.rows.map((x) => String(x.certificate_number)); } },
  {
    tables: ["recipient_groups", "recipient_group_members", "recipient_group_children"],
    sql: [
      "SELECT * FROM recipient_groups WHERE deleted_at IS NULL",
      "SELECT m.group_id, m.recipient_id FROM recipient_group_members m JOIN recipients r ON r.id = m.recipient_id AND r.deleted_at IS NULL WHERE m.deleted_at IS NULL",
      "SELECT c.group_id, c.child_group_id FROM recipient_group_children c JOIN recipient_groups g ON g.id = c.child_group_id AND g.deleted_at IS NULL WHERE c.deleted_at IS NULL",
    ],
    apply: (db, [groups, members, children]) => {
      const collect = (rows: pg.QueryResultRow[], column: string) => {
        const map = new Map<string, string[]>();
        for (const row of rows) map.set(row.group_id, [...(map.get(row.group_id) ?? []), String(row[column])]);
        return map;
      };
      const membersByGroup = collect(members.rows, "recipient_id");
      const childrenByGroup = collect(children.rows, "child_group_id");
      db.recipientGroups = groups.rows.map((row): RecipientGroup => ({
        id: row.id, organizationId: row.organization_id, name: row.name, description: row.description ?? "",
        recipientIds: membersByGroup.get(row.id) ?? [], childGroupIds: childrenByGroup.get(row.id) ?? [],
        createdAt: iso(row.created_at), updatedAt: iso(row.updated_at),
      }));
    },
  },
  { tables: ["ai_settings"], sql: ["SELECT * FROM ai_settings LIMIT 1"], apply: (db, [r]) => { db.aiSettings = toAiSettings(r.rows[0]); } },
  { tables: ["ai_providers"], sql: ["SELECT * FROM ai_providers WHERE deleted_at IS NULL ORDER BY created_at, id"], apply: (db, [r]) => { db.aiProviders = r.rows.map(toAiProvider); } },
  { tables: ["ai_agents"], sql: ["SELECT * FROM ai_agents WHERE deleted_at IS NULL ORDER BY key"], apply: (db, [r]) => { db.aiAgents = r.rows.map(toAiAgent); } },
  { tables: ["ai_model_prices"], sql: ["SELECT * FROM ai_model_prices WHERE deleted_at IS NULL ORDER BY model"], apply: (db, [r]) => { db.aiModelPrices = r.rows.map(toAiModelPrice); } },
  { tables: ["ai_public_usage"], sql: ["SELECT * FROM ai_public_usage WHERE deleted_at IS NULL ORDER BY day"], apply: (db, [r]) => { db.aiPublicUsage = r.rows.map(toAiPublicUsage); } },
  { tables: ["ai_org_usage"], sql: ["SELECT * FROM ai_org_usage WHERE deleted_at IS NULL ORDER BY day"], apply: (db, [r]) => { db.aiOrgUsage = r.rows.map(toAiOrgUsage); } },
  { tables: ["ai_credit_packs"], sql: ["SELECT * FROM ai_credit_packs WHERE deleted_at IS NULL ORDER BY sort_order, credits"], apply: (db, [r]) => { db.aiCreditPacks = r.rows.map(toAiCreditPack); } },
  { tables: ["countries"], sql: ["SELECT * FROM countries WHERE deleted_at IS NULL ORDER BY name"], apply: (db, [r]) => { db.countries = r.rows.map(toCountry); } },
];

const SCHEMA_MARKERS = ["users", "platform_templates", "ai_agents", "ai_model_prices", "countries", "ai_org_usage", "data_changes"];

/** Reads the working set. Log tables are never loaded (see logs.ts). */
export async function loadDatabase(): Promise<Database> {
  const client = await pool().connect();
  try {
    const ready = await client.query<{ ok: boolean }>(`SELECT ${SCHEMA_MARKERS.map((t) => `to_regclass('public.${t}') IS NOT NULL`).join(" AND ")} AS ok`);
    if (!ready.rows[0]?.ok) throw new DatabaseNotReadyError();
    const wholeSql = WHOLE_TABLES.flatMap((w) => w.sql);
    const results = await consistentRead(client, ["SELECT COALESCE(max(seq), 0) AS seq FROM data_changes", ...ROW_TABLES.map((t) => `SELECT * FROM ${t.table} WHERE deleted_at IS NULL`), ...wholeSql]);
    const loaded = { newAuditLogs: [], newVerificationLogs: [], newEmails: [], sql: [] } as unknown as Database;
    ROW_TABLES.forEach((t, i) => t.set(loaded, results[1 + i].rows.map(t.map) as never[]));
    let at = 1 + ROW_TABLES.length;
    for (const w of WHOLE_TABLES) {
      w.apply(loaded, results.slice(at, at + w.sql.length));
      at += w.sql.length;
    }
    // snapshot first: anything ensureDirectoryShape fills in counts as a change and is persisted on the next save
    remember(loaded);
    ensureDirectoryShape(loaded);
    snapshotState.__aiveeraSeq = Number(results[0].rows[0].seq);
    return loaded;
  } finally {
    client.release();
  }
}

/** Refreshes what other servers (or SQL sessions) changed since the last sync. Returns the tables that were refreshed. */
async function applyChanges(client: pg.PoolClient, db: Database): Promise<string[]> {
  const since = snapshotState.__aiveeraSeq ?? 0;
  const res = await client.query<{ seq: string; table_name: string; row_key: string | null }>("SELECT seq, table_name, row_key FROM data_changes WHERE seq > $1 ORDER BY seq", [since]);
  if (!res.rows.length) return [];
  const keys = new Map<string, Set<string>>();
  for (const r of res.rows) {
    const set = keys.get(r.table_name) ?? new Set<string>();
    if (r.row_key) set.add(r.row_key);
    keys.set(r.table_name, set);
  }
  // read everything first, then apply at once, so readers never see half of a change
  const apply: (() => void)[] = [];
  for (const t of ROW_TABLES) {
    const ids = keys.get(t.table);
    if (!ids?.size) continue;
    const rows = (await client.query(`SELECT * FROM ${t.table} WHERE id = ANY($1) AND deleted_at IS NULL`, [[...ids]])).rows.map(t.map);
    apply.push(() => {
      const fresh = new Map(rows.map((r) => [r.id, r]));
      const next: { id: string }[] = [];
      for (const current of t.get(db)) {
        if (!ids.has(current.id)) { next.push(current); continue; }
        const row = fresh.get(current.id);
        if (!row) continue;
        // keep the same object, so code holding a reference sees the new values
        next.push(Object.assign(current, row));
        fresh.delete(current.id);
      }
      t.set(db, [...next, ...fresh.values()] as never[]);
    });
  }
  for (const w of WHOLE_TABLES) {
    if (!w.tables.some((t) => keys.has(t))) continue;
    const results: pg.QueryResult[] = [];
    for (const q of w.sql) results.push(await client.query(q));
    apply.push(() => w.apply(db, results));
  }
  for (const a of apply) a();
  const affected = new Set([...keys.keys()].flatMap((t) => WHOLE_TABLES.find((w) => w.tables.includes(t))?.tables ?? [t]));
  // rows derived from several tables (group members depend on recipients) are refreshed in the snapshot together
  if (affected.has("recipients")) affected.add("recipient_group_members");
  const snapshot = snapshotState.__aiveeraSnapshot;
  if (snapshot) for (const t of tableRows(db)) if (affected.has(t.table)) snapshot.set(t.table, new Map(t.rows.map((r) => [keyOf(t, r), JSON.stringify(r)])));
  snapshotState.__aiveeraSeq = Number(res.rows[res.rows.length - 1].seq);
  return [...affected];
}

/** Brings the working set up to date (reads only). */
export async function syncDatabase(db: Database): Promise<void> {
  const client = await pool().connect();
  try {
    await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY");
    await applyChanges(client, db);
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

/** Every writer takes this lock until commit (the change triggers take it too). */
const WRITE_LOCK = 7201001;

/** Runs one change in a transaction on top of the latest committed data: lock → sync → change → write the differences. */
export async function transact<T>(db: Database, fn: (db: Database) => T): Promise<T> {
  const client = await pool().connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock($1)", [WRITE_LOCK]);
    await applyChanges(client, db);
    const result = fn(db);
    await saveChanges(client, db);
    const seq = await client.query("SELECT COALESCE(max(seq), 0) AS seq FROM data_changes");
    await client.query("COMMIT");
    snapshotState.__aiveeraSeq = Math.max(snapshotState.__aiveeraSeq ?? 0, Number(seq.rows[0].seq));
    return result;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

// =============================================================================================
// Change-tracking persistence
// =============================================================================================

type Value = unknown;
interface TableRows {
  table: string;
  pk: string[];
  cols: string[];
  rows: Value[][];
}

const j = (v: unknown) => (v == null ? null : JSON.stringify(v));

/** Every persisted table, in parent → child order, with the row values the model maps to. */
function tableRows(db: Database): TableRows[] {
  const s = db.settings;
  const knownRecipients = new Set(db.recipients.map((r) => r.id));
  const knownGroups = new Set((db.recipientGroups ?? []).map((g) => g.id));
  return [
    {
      table: "platform_settings", pk: ["id"],
      cols: ["id", "platform_name", "support_email", "sales_email", "allow_registration", "require_org_verification", "require_email_verification", "enforce_mfa_for_privileged",
        "session_hours", "password_min_length", "max_failed_logins", "verify_rate_limit_per_minute", "api_rate_limit_per_minute", "not_found_threshold", "maintenance_banner",
        "require_mfa_for_platform_admins", "retention_audit_days", "retention_verification_days", "retention_email_days", "retention_webhook_days", "retention_deleted_days", "retention_archive", "error_alerts_enabled",
        "pdf_signing_enabled", "pdf_tsa_url"],
      rows: [[true, s.platformName, s.supportEmail, s.salesEmail, s.allowRegistration, s.requireOrgVerification, s.requireEmailVerification, s.enforceMfaForPrivileged,
        s.sessionHours, s.passwordMinLength, s.maxFailedLogins, s.verifyRateLimitPerMinute, s.apiRateLimitPerMinute, s.notFoundThreshold, s.maintenanceBanner,
        s.requireMfaForPlatformAdmins, s.retentionAuditDays, s.retentionVerificationDays, s.retentionEmailDays, s.retentionWebhookDays, s.retentionDeletedDays ?? 90, s.retentionArchive, s.errorAlertsEnabled,
        // a settings object loaded before these columns existed has no value: keep the defaults rather than turning
        // signing or time-stamps off ("" is only ever an administrator's choice)
        s.pdfSigningEnabled ?? true, s.pdfTsaUrl ?? DEFAULT_TSA_URL]],
    },
    {
      table: "ai_settings", pk: ["id"], cols: ["id", "enabled", "daily_requests_per_org", "public_requests_per_hour", "updated_at", "updated_by"],
      rows: [[true, db.aiSettings.enabled, db.aiSettings.dailyRequestsPerOrg, db.aiSettings.publicRequestsPerHour, db.aiSettings.updatedAt, db.aiSettings.updatedBy]],
    },
    {
      table: "ai_providers", pk: ["id"],
      cols: ["id", "name", "protocol", "base_url", "api_key_encrypted", "api_key_hint", "default_model", "enabled", "created_at", "updated_at"],
      rows: db.aiProviders.map((p) => [p.id, p.name, p.protocol, p.baseUrl, p.apiKeyEncrypted, p.apiKeyHint, p.defaultModel, p.enabled, p.createdAt, p.updatedAt]),
    },
    {
      table: "ai_agents", pk: ["key"],
      cols: ["key", "name", "description", "provider_id", "model", "system_prompt", "max_tokens", "temperature", "reasoning_effort", "credit_cost", "enabled", "updated_at"],
      rows: db.aiAgents.map((a) => [a.key, a.name, a.description, a.providerId, a.model, a.systemPrompt, a.maxTokens, a.temperature, a.reasoningEffort, a.creditCost, a.enabled, a.updatedAt]),
    },
    {
      table: "ai_credit_packs", pk: ["id"], cols: ["id", "name", "credits", "price_usd", "active", "sort_order", "updated_at"],
      rows: db.aiCreditPacks.map((p) => [p.id, p.name, p.credits, p.priceUsd, p.active, p.sortOrder, p.updatedAt]),
    },
    {
      table: "ai_credit_purchases", pk: ["id"],
      cols: ["id", "organization_id", "pack_id", "pack_name", "credits", "price_usd", "purchased_by", "created_at", "expires_at"],
      rows: db.aiCreditPurchases.map((p) => [p.id, p.organizationId, p.packId, p.packName, p.credits, p.priceUsd, p.purchasedBy, p.createdAt, p.expiresAt]),
    },
    {
      table: "ai_org_usage", pk: ["day", "organization_id", "agent_key"],
      cols: ["day", "organization_id", "agent_key", "requests", "credits", "input_tokens", "output_tokens", "cost_usd"],
      rows: db.aiOrgUsage.map((u) => [u.day, u.organizationId, u.agentKey, u.requests, u.credits, u.inputTokens, u.outputTokens, u.costUsd]),
    },
    {
      table: "ai_model_prices", pk: ["model"], cols: ["model", "input_per_mtok", "output_per_mtok", "updated_at"],
      rows: db.aiModelPrices.map((m) => [m.model, m.inputPerMtok, m.outputPerMtok, m.updatedAt]),
    },
    {
      table: "ai_public_usage", pk: ["day", "agent_key", "model"], cols: ["day", "agent_key", "model", "requests", "input_tokens", "output_tokens"],
      rows: db.aiPublicUsage.map((u) => [u.day, u.agentKey, u.model, u.requests, u.inputTokens, u.outputTokens]),
    },
    {
      table: "countries", pk: ["code"], cols: ["code", "name", "active", "updated_at"],
      rows: db.countries.map((c) => [c.code, c.name, c.active, c.updatedAt]),
    },
    {
      table: "plans", pk: ["id"],
      cols: ["id", "name", "description", "price_monthly", "price_yearly", "certificate_limit", "staff_limit", "features", "highlight", "ai_credits_monthly", "status", "sort_order", "listed"],
      rows: db.plans.map((p) => [p.id, p.name, p.description, p.priceMonthly, p.priceYearly, p.certificateLimit, p.staffLimit, p.features, p.highlight, p.aiCreditsMonthly, p.status, p.sortOrder, p.listed]),
    },
    {
      table: "categories", pk: ["id"], cols: ["id", "name", "slug", "description", "active"],
      rows: db.categories.map((c) => [c.id, c.name, c.slug, c.description, c.active]),
    },
    {
      table: "email_templates", pk: ["key"], cols: ["key", "name", "description", "subject", "body", "subject_b", "body_b", "variables", "updated_at"],
      rows: db.emailTemplates.map((t) => [t.key, t.name, t.description, t.subject, t.body, t.subjectB ?? null, t.bodyB ?? null, t.variables, t.updatedAt]),
    },
    {
      table: "organizations", pk: ["id"],
      cols: ["id", "org_code", "name", "slug", "logo", "website", "email", "phone", "address", "country", "description", "registration_number", "verification_status",
        "verification_note", "plan_id", "billing_cycle", "branding", "custom_domain", "custom_domain_verified", "settings", "ai_extra_credits",
        "custom_certificate_limit", "custom_staff_limit", "custom_ai_credits_monthly", "created_at", "updated_at"],
      rows: db.organizations.map((o) => [o.id, o.orgCode, o.name, o.slug, o.logo, o.website, o.email, o.phone, o.address, o.country || null, o.description, o.registrationNumber,
        o.verificationStatus, o.verificationNote, o.planId, o.billingCycle, j(o.branding), o.customDomain, o.customDomainVerified, j(o.settings), o.aiExtraCredits ?? 0,
        o.customCertificateLimit ?? null, o.customStaffLimit ?? null, o.customAiCreditsMonthly ?? null, o.createdAt, o.updatedAt]),
    },
    {
      table: "users", pk: ["id"],
      cols: ["id", "name", "email", "password_hash", "role", "status", "organization_id", "permissions", "email_verified", "mfa_enabled", "mfa_secret", "mfa_pending_secret",
        "session_version", "failed_logins", "locked_until", "last_login_at", "locale", "created_at", "updated_at"],
      rows: db.users.map((u) => [u.id, u.name, u.email, u.passwordHash, u.role, u.status, u.organizationId, u.permissions, u.emailVerified, u.mfaEnabled, u.mfaSecret,
      u.mfaPendingSecret, u.sessionVersion, u.failedLogins, u.lockedUntil, u.lastLoginAt, u.locale ?? null, u.createdAt, u.updatedAt]),
    },
    {
      table: "memberships", pk: ["id"], cols: ["id", "user_id", "organization_id", "role", "status", "permissions", "created_at", "updated_at"],
      rows: (db.memberships ?? []).filter((m) => m.role === "org_admin" || m.role === "staff")
        .map((m) => [m.id, m.userId, m.organizationId, m.role, m.status, m.permissions, m.createdAt, m.updatedAt]),
    },
    {
      table: "auth_tokens", pk: ["id"], cols: ["id", "type", "user_id", "token_hash", "expires_at", "used_at", "created_at"],
      rows: db.tokens.map((t) => [t.id, t.type, t.userId, t.tokenHash, t.expiresAt, t.usedAt, t.createdAt]),
    },
    {
      table: "platform_templates", pk: ["id"],
      cols: ["id", "name", "description", "category", "type", "status", "min_plan", "featured", "sort_order", "canvas", "builtin_key", "version", "created_by",
        "created_at", "updated_at", "published_at"],
      rows: (db.platformTemplates ?? []).map((t) => [t.id, t.name, t.description, t.category, t.type, t.status, t.minPlan, t.featured, t.sortOrder, j(t.canvas),
      t.builtinKey, t.version, t.createdBy, t.createdAt, t.updatedAt, t.publishedAt]),
    },
    {
      table: "certificate_templates", pk: ["id"], cols: ["id", "organization_id", "name", "type", "description", "status", "design", "version", "created_by", "created_at", "updated_at"],
      rows: db.templates.map((t) => [t.id, t.organizationId, t.name, t.type, t.description, t.status, j(t.design), t.version, t.createdBy, t.createdAt, t.updatedAt]),
    },
    {
      table: "recipients", pk: ["id"], cols: ["id", "organization_id", "name", "email", "phone", "external_id", "department", "program", "created_at", "updated_at"],
      rows: db.recipients.map((r) => [r.id, r.organizationId, r.name, r.email, r.phone, r.externalId, r.department, r.program, r.createdAt, r.updatedAt]),
    },
    {
      table: "recipient_groups", pk: ["id"], cols: ["id", "organization_id", "name", "description", "created_at", "updated_at"],
      rows: (db.recipientGroups ?? []).map((g) => [g.id, g.organizationId, g.name, g.description ?? "", g.createdAt, g.updatedAt]),
    },
    {
      table: "recipient_group_members", pk: ["group_id", "recipient_id"], cols: ["group_id", "recipient_id"],
      rows: (db.recipientGroups ?? []).flatMap((g) => [...new Set(g.recipientIds)].filter((id) => knownRecipients.has(id)).map((id) => [g.id, id])),
    },
    {
      table: "recipient_group_children", pk: ["group_id", "child_group_id"], cols: ["group_id", "child_group_id"],
      rows: (db.recipientGroups ?? []).flatMap((g) => [...new Set(g.childGroupIds ?? [])].filter((id) => knownGroups.has(id) && id !== g.id).map((id) => [g.id, id])),
    },
    {
      table: "bulk_jobs", pk: ["id"],
      cols: ["id", "organization_id", "type", "status", "template_id", "total", "processed", "succeeded", "failed", "errors", "certificate_ids", "options", "approval",
        "scheduled_for", "schedule_timezone", "created_by", "created_at", "completed_at"],
      rows: db.jobs.map((b) => [b.id, b.organizationId, b.type, b.status, b.templateId, b.total, b.processed, b.succeeded, b.failed, j(b.errors ?? []), b.certificateIds,
      j(b.options), b.approval ? j(b.approval) : null, b.scheduledFor ?? null, b.scheduleTimezone ?? null, b.createdBy, b.createdAt, b.completedAt]),
    },
    {
      table: "certificates", pk: ["id"],
      cols: ["id", "certificate_number", "organization_id", "template_id", "recipient_id", "recipient_name", "recipient_email", "recipient_external_id", "title",
        "description", "type", "course_name", "course_duration", "grade", "credential_level", "metadata", "issuer_name", "issuer_designation", "issued_at", "expires_at",
        "status", "design", "certificate_hash", "signature", "verification_url", "replaced_by_id", "replaces_id", "revoked_at", "revoked_by", "revocation_reason",
        "revocation_public", "suspended_reason", "verification_count", "last_verified_at", "email_sent_at", "reminders_sent", "batch_id", "created_by", "issued_by",
        "issued_timestamp", "status_list_index", "approval", "scheduled_for", "schedule_timezone", "schedule_id", "schedule_send_email", "signatures", "signing", "created_at", "updated_at"],
      rows: db.certificates.map((c) => [c.id, c.certificateNumber, c.organizationId, c.templateId, c.recipientId, c.recipientName, c.recipientEmail,
        c.recipientExternalId, c.title, c.description, c.type, c.courseName, c.courseDuration, c.grade, c.credentialLevel, j(c.metadata ?? {}), c.issuerName,
        c.issuerDesignation, c.issuedAt, c.expiresAt, c.status, j(c.design), c.certificateHash, c.signature, c.verificationUrl, c.replacedById, c.replacesId,
        c.revokedAt, c.revokedBy ?? null, c.revocationReason, c.revocationPublic, c.suspendedReason, c.verificationCount, c.lastVerifiedAt, c.emailSentAt,
        c.remindersSent, c.batchId, c.createdBy, c.issuedBy, c.issuedTimestamp, c.statusListIndex ?? null, c.approval ? j(c.approval) : null,
        c.scheduledFor ?? null, c.scheduleTimezone ?? null, c.scheduleId ?? null, c.scheduleSendEmail ?? true, c.signatures?.length ? j(c.signatures) : null, c.signing ? j(c.signing) : null, c.createdAt, c.updatedAt]),
    },
    {
      table: "retired_certificate_numbers", pk: ["certificate_number"], cols: ["certificate_number"],
      rows: [...new Set(db.retiredNumbers)].map((n) => [n]),
    },
    {
      table: "fraud_reports", pk: ["id"],
      cols: ["id", "certificate_number", "reporter_name", "reporter_email", "reason", "details", "status", "resolution", "ip_address", "created_at", "resolved_at"],
      rows: db.fraudReports.map((f) => [f.id, f.certificateNumber, f.reporterName, f.reporterEmail, f.reason, f.details, f.status, f.resolution, f.ipAddress,
      f.createdAt, f.resolvedAt]),
    },
    {
      table: "api_keys", pk: ["id"],
      cols: ["id", "organization_id", "name", "prefix", "key_hash", "scopes", "created_by", "created_at", "last_used_at", "revoked_at", "request_count"],
      rows: db.apiKeys.map((k) => [k.id, k.organizationId, k.name, k.prefix, k.keyHash, k.scopes, k.createdBy, k.createdAt, k.lastUsedAt, k.revokedAt, k.requestCount]),
    },
    {
      table: "credential_signing_keys", pk: ["id"],
      cols: ["id", "organization_id", "algorithm", "public_jwk", "private_key", "status", "created_at", "retired_at"],
      rows: (db.signingKeys ?? []).map((k) => [k.id, k.organizationId, k.algorithm, j(k.publicJwk), k.privateKey, k.status, k.createdAt, k.retiredAt]),
    },
    {
      table: "pdf_signing_certificates", pk: ["id"],
      cols: ["id", "organization_id", "subject", "issuer", "serial_number", "fingerprint", "certificate_chain", "private_key", "not_before", "not_after", "source",
        "status", "uploaded_by", "created_at", "ended_at", "reminder_sent_at"],
      rows: (db.pdfSigningCertificates ?? []).map((c) => [c.id, c.organizationId, c.subject, c.issuer, c.serialNumber, c.fingerprint, c.chain, c.privateKey,
        c.notBefore, c.notAfter, c.source, c.status, c.uploadedBy, c.createdAt, c.endedAt, c.reminderSentAt]),
    },
    {
      table: "signatories", pk: ["id"],
      cols: ["id", "organization_id", "name", "designation", "email", "user_id", "signature_image", "active", "sign_links", "created_by", "created_at", "updated_at"],
      rows: (db.signatories ?? []).map((s) => [s.id, s.organizationId, s.name, s.designation, s.email, s.userId, s.signatureImage, s.active, j(s.signLinks ?? []),
        s.createdBy, s.createdAt, s.updatedAt]),
    },
    {
      table: "lms_integrations", pk: ["id"],
      cols: ["id", "organization_id", "name", "platform", "issuer", "client_id", "deployment_ids", "auth_login_url", "auth_token_url", "jwks_url", "tool_key_id",
        "tool_public_jwk", "tool_private_key", "api_base_url", "api_token", "api_token_hint", "sync_enabled", "last_sync_at", "last_sync_error", "active",
        "created_by", "created_at", "updated_at"],
      rows: (db.lmsIntegrations ?? []).map((i) => [i.id, i.organizationId, i.name, i.platform, i.issuer, i.clientId, i.deploymentIds, i.authLoginUrl, i.authTokenUrl,
        i.jwksUrl, i.toolKeyId, j(i.toolPublicJwk), i.toolPrivateKey, i.apiBaseUrl, i.apiToken, i.apiTokenHint, i.syncEnabled, i.lastSyncAt, i.lastSyncError,
        i.active, i.createdBy, i.createdAt, i.updatedAt]),
    },
    {
      table: "lms_courses", pk: ["id"],
      cols: ["id", "organization_id", "integration_id", "context_id", "lms_course_id", "title", "template_id", "certificate_title", "min_grade", "send_email",
        "active", "last_launch_at", "last_sync_at", "sync_cursor", "created_at", "updated_at"],
      rows: (db.lmsCourses ?? []).map((c) => [c.id, c.organizationId, c.integrationId, c.contextId, c.lmsCourseId, c.title, c.templateId, c.certificateTitle,
        c.minGrade, c.sendEmail, c.active, c.lastLaunchAt, c.lastSyncAt, c.syncCursor ?? null, c.createdAt, c.updatedAt]),
    },
    {
      table: "lms_issuances", pk: ["id"],
      cols: ["id", "organization_id", "integration_id", "course_id", "lms_user_id", "recipient_name", "recipient_email", "grade", "source", "status",
        "certificate_id", "error", "attempts", "created_at", "updated_at"],
      rows: (db.lmsIssuances ?? []).map((i) => [i.id, i.organizationId, i.integrationId, i.courseId, i.lmsUserId, i.recipientName, i.recipientEmail, i.grade,
        i.source, i.status, i.certificateId, i.error, i.attempts, i.createdAt, i.updatedAt]),
    },
    {
      table: "webhooks", pk: ["id"], cols: ["id", "organization_id", "url", "events", "secret", "active", "created_at", "last_delivery_at", "failure_count"],
      rows: db.webhooks.map((w) => [w.id, w.organizationId, w.url, w.events, w.secret, w.active, w.createdAt, w.lastDeliveryAt, w.failureCount]),
    },
  ];
}

/** Log rows waiting to be written with the current change. */
function pendingLogs(db: Database): TableRows[] {
  return [
    {
      table: "verification_logs", pk: ["id"],
      cols: ["id", "certificate_id", "certificate_number", "organization_id", "method", "result", "verified_at", "ip_address", "user_agent", "device", "country"],
      rows: db.newVerificationLogs.map((v) => [v.id, v.certificateId, v.certificateNumber, v.organizationId, v.method, v.result, v.verifiedAt, v.ipAddress, v.userAgent,
      v.device, v.country]),
    },
    {
      table: "audit_logs", pk: ["id"],
      cols: ["id", "user_id", "user_name", "organization_id", "action", "entity_type", "entity_id", "certificate_number", "ip_address", "user_agent",
        "previous_value", "new_value", "metadata", "created_at"],
      rows: db.newAuditLogs.map((a) => [a.id, a.userId, a.userName, a.organizationId, a.action, a.entityType, a.entityId, a.certificateNumber, a.ipAddress, a.userAgent,
      j(a.previousValue), j(a.newValue), j(a.metadata), a.createdAt]),
    },
    {
      table: "emails", pk: ["id"],
      cols: ["id", "to_address", "subject", "html", "text_body", "template", "organization_id", "status", "transport", "variant", "error", "created_at"],
      rows: db.newEmails.map((e) => [e.id, e.to, e.subject, e.html, e.text, e.template, e.organizationId, e.status, e.transport, e.variant ?? null, e.error, e.createdAt]),
    },
  ];
}

/** table → (primary key → serialized row) of what PostgreSQL currently holds */
type Snapshot = Map<string, Map<string, string>>;
const snapshotState = globalThis as typeof globalThis & { __aiveeraSnapshot?: Snapshot; __aiveeraSeq?: number };

const keyOf = (t: TableRows, row: Value[]) => JSON.stringify(t.pk.map((c) => row[t.cols.indexOf(c)]));

function snapshotOf(tables: TableRows[]): Snapshot {
  return new Map(tables.map((t) => [t.table, new Map(t.rows.map((r) => [keyOf(t, r), JSON.stringify(r)]))]));
}

/** Records the model as the state PostgreSQL holds (after a load or a successful save). */
function remember(db: Database) {
  snapshotState.__aiveeraSnapshot = snapshotOf(tableRows(db));
}

/** Forgets the snapshot (used when the in-memory model is discarded). */
export function forgetSnapshot() {
  snapshotState.__aiveeraSnapshot = undefined;
  snapshotState.__aiveeraSeq = undefined;
}

const MAX_PARAMS = 30000;

/**
 * Soft delete: rows of these tables are never removed. A row that leaves the model gets deleted_at set
 * (db/postgres/017_soft_delete.sql), every read skips it, and saving the same key again brings it back.
 * The singleton settings rows are never deleted, so they have no deleted_at column.
 */
const HARD_ROWS = new Set(["platform_settings", "ai_settings", "verification_logs", "audit_logs", "emails"]);
const softDeleted = (table: string) => !HARD_ROWS.has(table);

/**
 * Columns that, once set, a save never clears. A certificate's status-list index is signed into its Open Badges
 * credential, so losing it would let another certificate take the same revocation bit; a stale working copy that
 * holds NULL keeps the stored value (and the unique index then rejects a duplicate instead of corrupting the list).
 */
const KEEP_WHEN_NULL: Record<string, string[]> = { certificates: ["status_list_index"] };

async function upsert(client: pg.PoolClient, t: TableRows, rows: Value[][]) {
  const nonKey = t.cols.filter((c) => !t.pk.includes(c));
  const keep = KEEP_WHEN_NULL[t.table] ?? [];
  const assign = (c: string) => (keep.includes(c) ? `${c} = COALESCE(EXCLUDED.${c}, ${t.table}.${c})` : `${c} = EXCLUDED.${c}`);
  const sets = [...nonKey.map(assign), ...(softDeleted(t.table) ? ["deleted_at = NULL", "is_deleted = false"] : [])];
  const conflict = sets.length
    ? `ON CONFLICT (${t.pk.join(", ")}) DO UPDATE SET ${sets.join(", ")}`
    : `ON CONFLICT (${t.pk.join(", ")}) DO NOTHING`;
  const perBatch = Math.max(1, Math.floor(MAX_PARAMS / t.cols.length));
  for (let i = 0; i < rows.length; i += perBatch) {
    const slice = rows.slice(i, i + perBatch);
    const params: Value[] = [];
    const tuples = slice.map((row) => {
      const marks = row.map((v) => {
        params.push(v);
        return `$${params.length}`;
      });
      return `(${marks.join(", ")})`;
    });
    await client.query(`INSERT INTO ${t.table} (${t.cols.join(", ")}) VALUES ${tuples.join(", ")} ${conflict}`, params);
  }
}

async function remove(client: pg.PoolClient, t: TableRows, keys: string[]) {
  const parsed = keys.map((k) => JSON.parse(k) as Value[]);
  for (let i = 0; i < parsed.length; i += 5000) {
    const slice = parsed.slice(i, i + 5000);
    const statement = softDeleted(t.table) ? `UPDATE ${t.table} SET deleted_at = now()` : `DELETE FROM ${t.table}`;
    const live = softDeleted(t.table) ? " AND deleted_at IS NULL" : "";
    if (t.pk.length === 1) {
      await client.query(`${statement} WHERE ${t.pk[0]} = ANY($1)${live}`, [slice.map((k) => k[0])]);
    } else {
      const arrays = t.pk.map((_, idx) => slice.map((k) => k[idx]));
      const casts = t.pk.map((_, idx) => `$${idx + 1}::text[]`).join(", ");
      await client.query(`${statement} WHERE (${t.pk.join(", ")}) IN (SELECT * FROM unnest(${casts}))${live}`, arrays);
    }
  }
}

/** Writes the rows that changed since the last load/save, and the pending log rows, inside the caller's transaction. */
async function saveChanges(client: pg.PoolClient, db: Database): Promise<{ upserted: number; deleted: number }> {
  ensureDirectoryShape(db);
  const tables = tableRows(db);
  const previous = snapshotState.__aiveeraSnapshot;
  const plan = tables.map((t) => {
    const before = previous?.get(t.table);
    const after = new Map<string, string>();
    const changed: Value[][] = [];
    for (const row of t.rows) {
      const key = keyOf(t, row);
      const text = JSON.stringify(row);
      after.set(key, text);
      if (before?.get(key) !== text) changed.push(row);
    }
    const gone = before ? [...before.keys()].filter((k) => !after.has(k)) : [];
    return { t, changed, gone, after };
  });
  for (const q of db.sql) await client.query(q.text, q.params);
  for (const p of [...plan].reverse()) if (p.gone.length) await remove(client, p.t, p.gone);
  for (const p of plan) if (p.changed.length) await upsert(client, p.t, p.changed);
  for (const t of pendingLogs(db)) if (t.rows.length) await upsert(client, t, t.rows);
  db.sql = [];
  db.newAuditLogs = [];
  db.newVerificationLogs = [];
  db.newEmails = [];
  snapshotState.__aiveeraSnapshot = new Map(plan.map((p) => [p.t.table, p.after]));
  return { upserted: plan.reduce((n, p) => n + p.changed.length, 0), deleted: plan.reduce((n, p) => n + p.gone.length, 0) };
}
