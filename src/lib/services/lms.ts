import { z } from "zod";
import { mutate, getDb } from "@/lib/db/store";
import { sqlQuery } from "@/lib/db/postgres";
import { newId } from "@/lib/crypto";
import { encryptSecret, secretHint } from "@/lib/ai/secret-box";
import { todayDate } from "@/lib/utils";
import { hasFeature, issuanceBlockReason } from "@/lib/services/plans";
import { recordAudit, type ActorContext } from "@/lib/services/audit";
import {
  certificateInputSchema, createCertificateTx, dispatchApprovalRequested, dispatchIssued, replacedOriginal,
} from "@/lib/services/certificates";
import { generateToolKey, type LtiLaunch } from "@/lib/lms/lti";
import { PLATFORM_LABELS } from "@/lib/lms/platforms";
import { lmsApiFor, LmsApiError, type LmsApi } from "@/lib/lms/adapters";
import { assertPublicUrl, BlockedHostError, isPrivateHostname, privateNetworkAllowed } from "@/lib/net/public-host";
import type { Certificate, Database, LmsCourse, LmsIntegration, LmsIssuance, LmsPlatform, Organization } from "@/lib/types";

/**
 * LMS integration (AV-79). A learner who completes a mapped LMS course gets a certificate without anyone issuing it:
 *  A. LTI launch: the course has a "Get your certificate" link that the LMS unlocks on completion; opening it issues
 *     the certificate (with an API token, completion and grade are confirmed with the LMS first).
 *  B. Scheduled check (lms-sync job): with an API token, AIVEERA reads completions from Moodle or Canvas and issues
 *     the certificates of learners who never opened the link.
 * Both go through issueCompletion: one certificate per learner and course (lms_issuances), plan and quota checks,
 * the approval workflow (AV-75) and signatories (AV-77) apply as for any certificate, and every outcome is audited.
 */

export const LMS_FEATURE = "lms_integration" as const;
/** Failed learners the scheduled check retries on its own; after that, only "Retry" in the integration screen. */
export const MAX_AUTO_ATTEMPTS = 5;
/** Certificates one scheduled run may issue across all organizations. */
export const MAX_ISSUES_PER_RUN = 200;

export class LmsError extends Error {}


/** Writes made by an integration are attributed to the person who set it up; the name says it was the LMS. */
export function lmsActor(integration: Pick<LmsIntegration, "name" | "createdBy" | "organizationId">): ActorContext {
  return { user: integration.createdBy ? { id: integration.createdBy, name: `LMS integration ${integration.name}` } : null, organizationId: integration.organizationId, client: null };
}

export function orgIntegrations(db: Database, orgId: string) {
  return (db.lmsIntegrations ?? []).filter((i) => i.organizationId === orgId).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

export function integrationCourses(db: Database, integrationId: string) {
  return (db.lmsCourses ?? []).filter((c) => c.integrationId === integrationId).sort((a, b) => a.title.localeCompare(b.title));
}

export function integrationIssuances(db: Database, integrationId: string) {
  return (db.lmsIssuances ?? []).filter((i) => i.integrationId === integrationId).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

function findIntegration(db: Database, orgId: string, id: string) {
  const integration = (db.lmsIntegrations ?? []).find((i) => i.id === id && i.organizationId === orgId);
  if (!integration) throw new LmsError("Integration not found.");
  return integration;
}

/** Audit view of an integration: never the keys or the token. */
function auditView(i: LmsIntegration) {
  return {
    name: i.name, platform: i.platform, issuer: i.issuer, clientId: i.clientId, deploymentIds: i.deploymentIds, authLoginUrl: i.authLoginUrl,
    authTokenUrl: i.authTokenUrl, jwksUrl: i.jwksUrl, apiBaseUrl: i.apiBaseUrl, apiToken: i.apiTokenHint ? `••••${i.apiTokenHint}` : i.apiToken ? "set" : null,
    syncEnabled: i.syncEnabled, active: i.active,
  };
}

function courseView(c: LmsCourse, db: Database) {
  return {
    title: c.title, lmsCourseId: c.lmsCourseId, contextId: c.contextId, template: db.templates.find((t) => t.id === c.templateId)?.name ?? null,
    certificateTitle: c.certificateTitle, minGrade: c.minGrade, sendEmail: c.sendEmail, active: c.active,
  };
}

const httpUrl = (label: string) =>
  z.string().trim().max(500).refine((v) => !v || /^https?:\/\/[^\s]+$/i.test(v), `${label} must be a web address (https://…).`)
    .refine((v) => !v || process.env.NODE_ENV !== "production" || v.toLowerCase().startsWith("https://"), `${label} must use HTTPS.`)
    .refine((v) => !v || privateNetworkAllowed() || !isPrivateHost(v), `${label} must be a public internet address.`);

function isPrivateHost(url: string): boolean {
  try {
    return isPrivateHostname(new URL(url).hostname);
  } catch {
    return false; // the format check above reports it
  }
}

/**
 * The addresses AIVEERA itself fetches (key set, API) must resolve to public addresses (checked again before each
 * request). Run before saving, outside mutate(): it looks the names up in DNS.
 */
export async function checkIntegrationHosts(input: { jwksUrl?: string | null; apiBaseUrl?: string | null }): Promise<void> {
  const urls: [string, string | null | undefined][] = [["Public keyset URL", input.jwksUrl], ["LMS address", input.apiBaseUrl]];
  for (const [label, url] of urls) {
    if (!url) continue;
    try {
      await assertPublicUrl(url);
    } catch (e) {
      if (e instanceof BlockedHostError) throw new LmsError(`${label} must be a public internet address.`);
      throw e;
    }
  }
}

export const integrationInputSchema = z.object({
  name: z.string().trim().min(2, "Give the connection a name.").max(80),
  issuer: z.string().trim().max(500),
  clientId: z.string().trim().max(200),
  deploymentIds: z.array(z.string().trim().min(1).max(200)).max(50),
  authLoginUrl: httpUrl("Authentication request URL"),
  authTokenUrl: httpUrl("Access token URL"),
  jwksUrl: httpUrl("Public keyset URL"),
  apiBaseUrl: httpUrl("LMS address").nullable(),
  /** undefined = keep the stored token; "" = remove it */
  apiToken: z.string().trim().max(500).optional(),
  syncEnabled: z.boolean(),
  active: z.boolean(),
});
export type IntegrationInput = z.infer<typeof integrationInputSchema>;

export function createIntegrationTx(db: Database, ctx: ActorContext, org: Organization, input: { name: string; platform: LmsPlatform }): LmsIntegration {
  if (!hasFeature(db, org, LMS_FEATURE)) throw new LmsError("LMS integration requires the Business plan or higher.");
  const name = input.name.trim();
  if (name.length < 2) throw new LmsError("Give the connection a name.");
  if (!(input.platform in PLATFORM_LABELS)) throw new LmsError("Choose an LMS.");
  const now = new Date().toISOString();
  const integration: LmsIntegration = {
    id: newId("lms"), organizationId: org.id, name: name.slice(0, 80), platform: input.platform,
    issuer: "", clientId: "", deploymentIds: [], authLoginUrl: "", authTokenUrl: "", jwksUrl: "",
    ...generateToolKey(),
    apiBaseUrl: null, apiToken: null, apiTokenHint: null, syncEnabled: false, lastSyncAt: null, lastSyncError: null,
    active: true, createdBy: ctx.user?.id ?? null, createdAt: now, updatedAt: now,
  };
  db.lmsIntegrations = [...(db.lmsIntegrations ?? []), integration];
  recordAudit(db, ctx, { action: "lms.integration_created", entityType: "lms_integration", entityId: integration.id, organizationId: org.id, newValue: auditView(integration) });
  return integration;
}

export function updateIntegrationTx(db: Database, ctx: ActorContext, orgId: string, id: string, raw: IntegrationInput): LmsIntegration {
  const input = integrationInputSchema.parse(raw);
  const integration = findIntegration(db, orgId, id);
  const before = auditView(integration);
  // the issuer is kept exactly as typed: platforms compare it character for character
  Object.assign(integration, {
    name: input.name, issuer: input.issuer, clientId: input.clientId,
    deploymentIds: [...new Set(input.deploymentIds)], authLoginUrl: input.authLoginUrl, authTokenUrl: input.authTokenUrl, jwksUrl: input.jwksUrl,
    apiBaseUrl: input.apiBaseUrl || null, active: input.active,
  });
  if (input.apiToken !== undefined) {
    integration.apiToken = input.apiToken ? encryptSecret(input.apiToken) : null;
    integration.apiTokenHint = input.apiToken ? secretHint(input.apiToken) || null : null;
  }
  if (integration.platform === "lti" && (integration.apiBaseUrl || integration.apiToken)) {
    integration.apiBaseUrl = null;
    integration.apiToken = null;
    integration.apiTokenHint = null;
  }
  if (ctx.user && (!integration.createdBy || !db.users.some((u) => u.id === integration.createdBy))) integration.createdBy = ctx.user.id;
  if (input.syncEnabled && !(integration.apiBaseUrl && integration.apiToken)) throw new LmsError("Add the LMS address and an API token to turn on the automatic completion check.");
  integration.syncEnabled = input.syncEnabled;
  if (!integration.syncEnabled) integration.lastSyncError = null;
  integration.updatedAt = new Date().toISOString();
  recordAudit(db, ctx, { action: "lms.integration_updated", entityType: "lms_integration", entityId: id, organizationId: orgId, previousValue: before, newValue: auditView(integration) });
  return integration;
}

/** Removes a connection and its course mappings. Certificates it issued stay valid; its log rows are kept in the database. */
export function deleteIntegrationTx(db: Database, ctx: ActorContext, orgId: string, id: string) {
  const integration = findIntegration(db, orgId, id);
  db.lmsIntegrations = db.lmsIntegrations.filter((i) => i.id !== id);
  db.lmsCourses = (db.lmsCourses ?? []).filter((c) => c.integrationId !== id);
  db.lmsIssuances = (db.lmsIssuances ?? []).filter((i) => i.integrationId !== id);
  recordAudit(db, ctx, { action: "lms.integration_deleted", entityType: "lms_integration", entityId: id, organizationId: orgId, previousValue: auditView(integration) });
}

export const courseInputSchema = z.object({
  id: z.string().max(40).nullable(),
  title: z.string().trim().min(2, "Enter the course name.").max(160),
  lmsCourseId: z.string().trim().max(100).nullable(),
  templateId: z.string().max(40).nullable(),
  certificateTitle: z.string().trim().max(160).nullable(),
  minGrade: z.number().min(0, "The minimum grade is a percentage from 0 to 100.").max(100, "The minimum grade is a percentage from 0 to 100.").nullable(),
  sendEmail: z.boolean(),
  active: z.boolean(),
});
export type CourseInput = z.infer<typeof courseInputSchema>;

/** Adds a course by its LMS id (for the scheduled check) or updates a course's mapping. */
export function saveCourseTx(db: Database, ctx: ActorContext, orgId: string, integrationId: string, raw: CourseInput): LmsCourse {
  const input = courseInputSchema.parse(raw);
  const integration = findIntegration(db, orgId, integrationId);
  if (input.templateId && !db.templates.some((t) => t.id === input.templateId && t.organizationId === orgId && t.status === "active")) {
    throw new LmsError("Choose one of your active templates.");
  }
  const lmsCourseId = input.lmsCourseId || null;
  const clash = lmsCourseId && (db.lmsCourses ?? []).find((c) => c.integrationId === integration.id && c.lmsCourseId === lmsCourseId && c.id !== input.id);
  if (clash) throw new LmsError(`Course ${lmsCourseId} is already listed as "${clash.title}".`);
  const now = new Date().toISOString();
  let course = input.id ? (db.lmsCourses ?? []).find((c) => c.id === input.id && c.integrationId === integration.id) : undefined;
  if (input.id && !course) throw new LmsError("Course not found.");
  const before = course ? courseView(course, db) : null;
  if (!course) {
    if (!lmsCourseId) throw new LmsError("Enter the course id from the LMS, or open the tool link in the course once to add it.");
    course = {
      id: newId("lmc"), organizationId: orgId, integrationId: integration.id, contextId: null, lmsCourseId, title: input.title, templateId: null,
      certificateTitle: null, minGrade: null, sendEmail: true, active: true, lastLaunchAt: null, lastSyncAt: null, createdAt: now, updatedAt: now,
    };
    db.lmsCourses = [...(db.lmsCourses ?? []), course];
  }
  if (!course.contextId && !lmsCourseId) throw new LmsError("Enter the course id from the LMS.");
  if (course.lmsCourseId !== lmsCourseId) course.syncCursor = null; // another LMS course: start from its first learner
  Object.assign(course, {
    title: input.title, lmsCourseId, templateId: input.templateId || null, certificateTitle: input.certificateTitle || null,
    minGrade: input.minGrade, sendEmail: input.sendEmail, active: input.active, updatedAt: now,
  });
  recordAudit(db, ctx, {
    action: before ? "lms.course_updated" : "lms.course_added", entityType: "lms_course", entityId: course.id, organizationId: orgId,
    previousValue: before, newValue: courseView(course, db), metadata: { integration: integration.name },
  });
  return course;
}

export function deleteCourseTx(db: Database, ctx: ActorContext, orgId: string, integrationId: string, courseId: string) {
  const integration = findIntegration(db, orgId, integrationId);
  const course = (db.lmsCourses ?? []).find((c) => c.id === courseId && c.integrationId === integration.id);
  if (!course) throw new LmsError("Course not found.");
  db.lmsCourses = db.lmsCourses.filter((c) => c.id !== courseId);
  db.lmsIssuances = (db.lmsIssuances ?? []).filter((i) => i.courseId !== courseId);
  recordAudit(db, ctx, { action: "lms.course_removed", entityType: "lms_course", entityId: courseId, organizationId: orgId, previousValue: courseView(course, db), metadata: { integration: integration.name } });
}

/** Finds or creates the course of a launch, filling in ids it did not have yet. */
export function registerLaunchCourseTx(db: Database, integration: LmsIntegration, launch: Pick<LtiLaunch, "contextId" | "contextTitle" | "lmsCourseId">): LmsCourse | null {
  if (!launch.contextId && !launch.lmsCourseId) return null;
  const courses = (db.lmsCourses ?? []).filter((c) => c.integrationId === integration.id);
  const now = new Date().toISOString();
  let course = (launch.contextId && courses.find((c) => c.contextId === launch.contextId)) || (launch.lmsCourseId && courses.find((c) => c.lmsCourseId === launch.lmsCourseId)) || null;
  if (!course) {
    course = {
      id: newId("lmc"), organizationId: integration.organizationId, integrationId: integration.id, contextId: launch.contextId, lmsCourseId: launch.lmsCourseId,
      title: (launch.contextTitle || `Course ${launch.lmsCourseId ?? launch.contextId}`).slice(0, 160), templateId: null, certificateTitle: null, minGrade: null,
      sendEmail: true, active: true, lastLaunchAt: now, lastSyncAt: null, createdAt: now, updatedAt: now,
    };
    db.lmsCourses = [...(db.lmsCourses ?? []), course];
    recordAudit(db, lmsActor(integration), {
      action: "lms.course_added", entityType: "lms_course", entityId: course.id, organizationId: integration.organizationId,
      newValue: courseView(course, db), metadata: { integration: integration.name, source: "launch" },
    });
    return course;
  }
  if (!course.contextId && launch.contextId) course.contextId = launch.contextId;
  if (!course.lmsCourseId && launch.lmsCourseId) course.lmsCourseId = launch.lmsCourseId;
  course.lastLaunchAt = now;
  course.updatedAt = now;
  return course;
}

/** A learner who completed a course, from a launch or from the LMS API. */
export interface Completion {
  lmsUserId: string;
  name: string;
  email: string | null;
  /** course grade in percent */
  grade: number | null;
  gradeText: string | null;
}

/** Whether a completion earns a certificate. Below the minimum grade is not a failure, just not (yet) eligible. */
export function eligibility(course: Pick<LmsCourse, "minGrade">, learner: Pick<Completion, "grade">): { ok: true } | { ok: false; failure: boolean; reason: string } {
  if (course.minGrade == null) return { ok: true };
  if (learner.grade == null) return { ok: false, failure: true, reason: `The course needs a grade of at least ${course.minGrade}%, but the LMS did not provide the grade. Add an API token so AIVEERA can read it.` };
  if (learner.grade < course.minGrade) return { ok: false, failure: false, reason: `Grade ${learner.grade}% is below the ${course.minGrade}% this course requires.` };
  return { ok: true };
}

/** The issuance that already covers this learner in this course (same LMS user, or same email). */
export function existingIssuance(db: Database, courseId: string, learner: Pick<Completion, "lmsUserId" | "email">): LmsIssuance | null {
  const rows = (db.lmsIssuances ?? []).filter((i) => i.courseId === courseId);
  return rows.find((i) => i.lmsUserId === learner.lmsUserId)
    ?? (learner.email ? rows.find((i) => i.status === "issued" && i.recipientEmail === learner.email) : undefined)
    ?? null;
}

export type IssueOutcome =
  | { kind: "issued"; issuance: LmsIssuance; certificate: Certificate }
  | { kind: "existing"; issuance: LmsIssuance; certificate: Certificate | null }
  | { kind: "not_eligible"; reason: string }
  | { kind: "failed"; issuance: LmsIssuance | null; reason: string };

/** Why the certificate cannot be issued right now, or null. Checked before anything changes. */
function blockReason(db: Database, org: Organization | undefined, integration: LmsIntegration, course: LmsCourse): string | null {
  if (!org) return "Organization not found.";
  if (!hasFeature(db, org, LMS_FEATURE)) return "LMS integration is not included in the organization's plan.";
  if (!integration.active) return "The LMS connection is turned off.";
  if (!integration.createdBy || !db.users.some((u) => u.id === integration.createdBy)) return "The team member who set up this LMS connection was removed. Save the connection again to take it over.";
  if (!course.active) return "Certificates are turned off for this course.";
  if (!course.templateId) return "The course is not mapped to a certificate template yet.";
  if (!db.templates.some((t) => t.id === course.templateId && t.organizationId === org.id && t.status === "active")) return "The course's certificate template was archived or deleted. Choose another one.";
  return issuanceBlockReason(db, org);
}

function certificateInput(db: Database, org: Organization, integration: LmsIntegration, course: LmsCourse, learner: Completion) {
  const tpl = db.templates.find((t) => t.id === course.templateId)!;
  return certificateInputSchema.safeParse({
    templateId: tpl.id,
    recipientName: learner.name,
    recipientEmail: learner.email,
    recipientExternalId: `lms:${integration.id}:${learner.lmsUserId}`.slice(0, 120),
    title: course.certificateTitle || course.title,
    description: `For successfully completing ${course.title}.`.slice(0, 1000),
    type: tpl.type || "course",
    courseName: course.title,
    grade: learner.gradeText ?? (learner.grade != null ? `${learner.grade}%` : null),
    issuerName: org.name,
    issuedAt: todayDate(),
    metadata: { lms: integration.name.slice(0, 300), lmsCourse: course.title.slice(0, 300) },
  });
}

/** Creates the learner's log row, or updates the one a failed attempt left, counting the attempt. */
function touchIssuanceTx(db: Database, integration: LmsIntegration, course: LmsCourse, learner: Completion, source: LmsIssuance["source"], existing: LmsIssuance | null): LmsIssuance {
  const now = new Date().toISOString();
  const issuance: LmsIssuance = existing ?? {
    id: newId("lmi"), organizationId: integration.organizationId, integrationId: integration.id, courseId: course.id, lmsUserId: learner.lmsUserId,
    recipientName: learner.name, recipientEmail: learner.email, grade: null, source, status: "failed", certificateId: null, error: null, attempts: 0,
    createdAt: now, updatedAt: now,
  };
  Object.assign(issuance, {
    recipientName: learner.name || issuance.recipientName, recipientEmail: learner.email ?? issuance.recipientEmail,
    grade: learner.gradeText ?? (learner.grade != null ? `${learner.grade}%` : issuance.grade), source, attempts: issuance.attempts + 1, updatedAt: now,
  });
  if (!existing) db.lmsIssuances = [...(db.lmsIssuances ?? []), issuance];
  return issuance;
}

function failIssuanceTx(db: Database, integration: LmsIntegration, course: LmsCourse, issuance: LmsIssuance, reason: string): IssueOutcome {
  issuance.status = "failed";
  issuance.error = reason;
  recordAudit(db, lmsActor(integration), {
    action: "lms.issue_failed", entityType: "lms_issuance", entityId: issuance.id, organizationId: integration.organizationId,
    metadata: { integration: integration.name, course: course.title, lmsUserId: issuance.lmsUserId, recipient: issuance.recipientName, source: issuance.source, attempt: issuance.attempts, reason },
  });
  return { kind: "failed", issuance, reason };
}

/** Records a failed attempt that happened before issuing was tried (for example the LMS API was unreachable). */
export function recordFailureTx(db: Database, integrationId: string, courseId: string, learner: Completion, source: LmsIssuance["source"], reason: string): IssueOutcome {
  const integration = (db.lmsIntegrations ?? []).find((i) => i.id === integrationId);
  const course = (db.lmsCourses ?? []).find((c) => c.id === courseId && c.integrationId === integrationId);
  if (!integration || !course) return { kind: "failed", issuance: null, reason };
  const existing = existingIssuance(db, course.id, learner);
  if (existing?.status === "issued") return { kind: "existing", issuance: existing, certificate: db.certificates.find((c) => c.id === existing.certificateId) ?? null };
  return failIssuanceTx(db, integration, course, touchIssuanceTx(db, integration, course, learner, source, existing), reason);
}

/**
 * Issues the certificate for one completion inside the current change, or records why it could not. Never throws for
 * an expected problem (no template, plan, quota, invalid learner data), so a failure is saved instead of rolled back.
 */
export function issueCompletionTx(db: Database, integrationId: string, courseId: string, learner: Completion, source: LmsIssuance["source"]): IssueOutcome {
  const integration = (db.lmsIntegrations ?? []).find((i) => i.id === integrationId);
  const course = (db.lmsCourses ?? []).find((c) => c.id === courseId && c.integrationId === integrationId);
  if (!integration || !course) return { kind: "failed", issuance: null, reason: "The LMS connection or course no longer exists." };
  const existing = existingIssuance(db, course.id, learner);
  if (existing?.status === "issued") {
    return { kind: "existing", issuance: existing, certificate: db.certificates.find((c) => c.id === existing.certificateId) ?? null };
  }
  const elig = eligibility(course, learner);
  if (!elig.ok && !elig.failure) return { kind: "not_eligible", reason: elig.reason };

  const org = db.organizations.find((o) => o.id === integration.organizationId);
  const ctx = lmsActor(integration);
  const issuance = touchIssuanceTx(db, integration, course, learner, source, existing);
  const fail = (reason: string) => failIssuanceTx(db, integration, course, issuance, reason);

  if (!elig.ok) return fail(elig.reason);
  const block = blockReason(db, org, integration, course);
  if (block) return fail(block);
  if ((learner.name ?? "").trim().length < 2) return fail("The LMS did not share the learner's name. Turn on sharing the launcher's name with the tool.");
  const parsed = certificateInput(db, org!, integration, course, learner);
  if (!parsed.success) return fail(`The learner's details cannot go on a certificate: ${parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`);

  const cert = createCertificateTx(db, ctx, org!, parsed.data, { issue: true, sendEmail: course.sendEmail && Boolean(parsed.data.recipientEmail) });
  issuance.status = "issued";
  issuance.certificateId = cert.id;
  issuance.error = null;
  recordAudit(db, ctx, {
    action: "lms.certificate_issued", entityType: "certificate", entityId: cert.id, certificateNumber: cert.certificateNumber, organizationId: integration.organizationId,
    newValue: { status: cert.status, recipient: cert.recipientName, grade: cert.grade },
    metadata: { integration: integration.name, platform: integration.platform, course: course.title, lmsUserId: learner.lmsUserId, source },
  });
  return { kind: "issued", issuance, certificate: cert };
}

/** Issues one completion and sends the webhooks once the change is saved. */
export async function issueCompletion(integrationId: string, courseId: string, learner: Completion, source: LmsIssuance["source"]): Promise<IssueOutcome> {
  const { outcome, replaced } = await mutate((db) => {
    const outcome = issueCompletionTx(db, integrationId, courseId, learner, source);
    return { outcome, replaced: outcome.kind === "issued" ? replacedOriginal(db, outcome.certificate) : null };
  });
  if (outcome.kind === "issued") {
    const cert = outcome.certificate;
    if (cert.status === "issued") dispatchIssued(cert.organizationId, cert, replaced);
    if (cert.status === "pending_approval") dispatchApprovalRequested(cert.organizationId, cert);
  }
  return outcome;
}

/** What the learner or instructor sees after a launch. */
export type LaunchResult =
  | { kind: "issued" | "existing"; certificate: Certificate | null; course: LmsCourse }
  | { kind: "not_complete"; course: LmsCourse; automatic: boolean }
  | { kind: "not_eligible" | "failed"; course: LmsCourse; reason: string }
  | { kind: "not_mapped"; course: LmsCourse | null }
  | { kind: "instructor"; course: LmsCourse | null; templateName: string | null; issued: number; failed: number };

/**
 * Handles a verified launch (A). Learners get their certificate; staff see whether the course is set up. With API
 * access, completion and grade are confirmed with the LMS first; without it the LMS's completion lock on the link is trusted.
 */
export async function handleLaunch(integrationId: string, launch: LtiLaunch, apiFor: (i: LmsIntegration) => LmsApi | null = (i) => lmsApiFor(i)): Promise<LaunchResult> {
  const course = await mutate((db) => {
    const integration = (db.lmsIntegrations ?? []).find((i) => i.id === integrationId);
    if (!integration) throw new LmsError("Integration not found.");
    return registerLaunchCourseTx(db, integration, launch);
  });
  const db = await getDb();
  const integration = db.lmsIntegrations.find((i) => i.id === integrationId)!;
  if (launch.role !== "learner") {
    const rows = course ? (db.lmsIssuances ?? []).filter((i) => i.courseId === course.id) : [];
    return {
      kind: "instructor", course, templateName: course?.templateId ? db.templates.find((t) => t.id === course.templateId)?.name ?? null : null,
      issued: rows.filter((r) => r.status === "issued").length, failed: rows.filter((r) => r.status === "failed").length,
    };
  }
  if (!course || !course.templateId || !course.active) return { kind: "not_mapped", course };

  const learner: Completion = { lmsUserId: launch.lmsUserId, name: launch.name, email: launch.email, grade: null, gradeText: null };
  const prior = existingIssuance(db, course.id, learner);
  if (prior?.status === "issued") return { kind: "existing", course, certificate: db.certificates.find((c) => c.id === prior.certificateId) ?? null };

  const api = course.lmsCourseId ? apiFor(integration) : null;
  if (api && course.lmsCourseId) {
    try {
      const status = await api.learnerStatus(course.lmsCourseId, launch.lmsUserId);
      if (!status.completed) return { kind: "not_complete", course, automatic: integration.syncEnabled };
      learner.grade = status.grade;
      learner.gradeText = status.gradeText;
    } catch (e) {
      // the LMS API is down or misconfigured: fall back to the completion lock on the link, unless a grade is required
      if (course.minGrade != null) {
        await mutate((d) => recordFailureTx(d, integrationId, course.id, learner, "launch", `Could not read the grade from the LMS: ${(e as Error).message}`));
        return { kind: "failed", course, reason: "Your grade could not be checked with the LMS right now. Your certificate will be issued once it can be." };
      }
    }
  }
  const outcome = await issueCompletion(integrationId, course.id, learner, "launch");
  if (outcome.kind === "issued" || outcome.kind === "existing") return { kind: outcome.kind, course, certificate: outcome.certificate };
  if (outcome.kind === "not_eligible") return { kind: "not_eligible", course, reason: outcome.reason };
  return { kind: "failed", course, reason: outcome.reason };
}

/** Issues a failed learner again (Retry in the integration screen). */
export async function retryIssuance(ctx: ActorContext, orgId: string, issuanceId: string): Promise<IssueOutcome> {
  const db = await getDb();
  const row = (db.lmsIssuances ?? []).find((i) => i.id === issuanceId && i.organizationId === orgId);
  if (!row) throw new LmsError("Log entry not found.");
  if (row.status === "issued") throw new LmsError("This learner already has the certificate.");
  const integration = db.lmsIntegrations.find((i) => i.id === row.integrationId);
  const course = db.lmsCourses.find((c) => c.id === row.courseId);
  if (!integration || !course) throw new LmsError("The LMS connection or course no longer exists.");
  const learner: Completion = { lmsUserId: row.lmsUserId, name: row.recipientName, email: row.recipientEmail, grade: null, gradeText: row.grade };
  const api = lmsApiFor(integration);
  if (api && course.lmsCourseId) {
    try {
      const status = await api.learnerStatus(course.lmsCourseId, row.lmsUserId);
      if (!status.completed) throw new LmsError("The LMS does not show this learner as having completed the course yet.");
      learner.grade = status.grade;
      learner.gradeText = status.gradeText;
    } catch (e) {
      if (e instanceof LmsError) throw e;
      throw new LmsError(`The LMS could not be asked: ${(e as Error).message}`);
    }
  } else if (row.grade) {
    const pct = Number.parseFloat(row.grade);
    learner.grade = Number.isFinite(pct) && row.grade.trim().endsWith("%") ? pct : null;
  }
  await mutate((d) => {
    recordAudit(d, ctx, { action: "lms.issue_retried", entityType: "lms_issuance", entityId: row.id, organizationId: orgId, metadata: { integration: integration.name, course: course.title, recipient: row.recipientName } });
  });
  return issueCompletion(integration.id, course.id, learner, row.source);
}

/** Checks the LTI key-set URL and, when given, the API token. Returns what the LMS said. */
export async function testIntegration(integration: LmsIntegration, apiFor: (i: LmsIntegration) => LmsApi | null = (i) => lmsApiFor(i)): Promise<{ lti: string; api: string | null }> {
  let lti: string;
  if (!integration.jwksUrl) lti = "The public keyset URL is missing.";
  else {
    try {
      await assertPublicUrl(integration.jwksUrl);
      const res = await fetch(integration.jwksUrl, { signal: AbortSignal.timeout(10_000), headers: { accept: "application/json" }, redirect: "error" });
      const body = (await res.json().catch(() => null)) as { keys?: unknown[] } | null;
      lti = res.ok && Array.isArray(body?.keys) && body.keys.length ? `Platform keys found (${body.keys.length}).` : `The public keyset URL did not return keys (HTTP ${res.status}).`;
    } catch (e) {
      lti = e instanceof BlockedHostError ? `The public keyset URL is not allowed: ${e.message}` : "The public keyset URL could not be reached.";
    }
  }
  const api = apiFor(integration);
  if (!api) return { lti, api: null };
  try {
    return { lti, api: `API connected: ${await api.test()}.` };
  } catch (e) {
    return { lti, api: e instanceof LmsApiError ? e.message : `API check failed: ${(e as Error).message}` };
  }
}

/**
 * Scheduled completion check (B, lms-sync job). For every connection with the check on, reads each mapped course's
 * completions from the LMS and issues the certificates still missing. Failed learners are retried up to MAX_AUTO_ATTEMPTS.
 */
export async function runLmsSync(opts: { apiFor?: (i: LmsIntegration) => LmsApi | null; maxIssues?: number } = {}): Promise<{ issued: number; failed: number; courses: number; errors: number }> {
  const apiFor = opts.apiFor ?? ((i: LmsIntegration) => lmsApiFor(i));
  let budget = opts.maxIssues ?? MAX_ISSUES_PER_RUN;
  const totals = { issued: 0, failed: 0, courses: 0, errors: 0 };
  const db = await getDb();
  const integrations = (db.lmsIntegrations ?? []).filter((i) => {
    const org = db.organizations.find((o) => o.id === i.organizationId);
    return i.active && i.syncEnabled && org && hasFeature(db, org, LMS_FEATURE);
  });
  for (const integration of integrations) {
    if (budget <= 0) break;
    let api: LmsApi | null;
    try {
      api = apiFor(integration);
    } catch (e) {
      api = null;
      await noteSync(integration.id, null, `The API token cannot be read: ${(e as Error).message}`);
      totals.errors++;
      continue;
    }
    if (!api) continue;
    const courses = (await getDb()).lmsCourses.filter((c) => c.integrationId === integration.id && c.active && c.templateId && c.lmsCourseId);
    let integrationError: string | null = null;
    for (const course of courses) {
      if (budget <= 0) break;
      totals.courses++;
      const current = await getDb();
      const handled = new Set((current.lmsIssuances ?? [])
        .filter((r) => r.courseId === course.id && (r.status === "issued" || r.attempts >= MAX_AUTO_ATTEMPTS))
        .map((r) => r.lmsUserId));
      let learners;
      let cursor: string | null;
      try {
        ({ learners, cursor } = await api.completions(course.lmsCourseId!, { skip: (id) => handled.has(id), limit: budget, after: course.syncCursor ?? null }));
      } catch (e) {
        integrationError = `${course.title}: ${(e as Error).message}`;
        totals.errors++;
        continue;
      }
      for (const learner of learners) {
        if (budget <= 0) break;
        const completion: Completion = { lmsUserId: learner.lmsUserId, name: learner.name, email: learner.email, grade: learner.grade, gradeText: learner.gradeText };
        const elig = eligibility(course, completion);
        if (!elig.ok && !elig.failure) continue;
        try {
          const outcome = await issueCompletion(integration.id, course.id, completion, "sync");
          if (outcome.kind === "issued") { totals.issued++; budget--; }
          if (outcome.kind === "failed") totals.failed++;
        } catch (e) {
          totals.errors++;
          console.error("[lms-sync] issuing failed:", (e as Error).message);
        }
      }
      await noteSync(integration.id, course.id, null, cursor);
    }
    await noteSync(integration.id, null, integrationError);
  }
  return totals;
}

async function noteSync(integrationId: string, courseId: string | null, error: string | null, cursor: string | null = null) {
  await mutate((db) => {
    const now = new Date().toISOString();
    if (courseId) {
      const course = (db.lmsCourses ?? []).find((c) => c.id === courseId);
      if (course) {
        course.lastSyncAt = now;
        course.syncCursor = cursor;
      }
      return;
    }
    const integration = (db.lmsIntegrations ?? []).find((i) => i.id === integrationId);
    if (!integration) return;
    integration.lastSyncAt = now;
    integration.lastSyncError = error;
  }).catch((e) => console.error("[lms-sync] could not save sync status:", (e as Error).message));
}

/** The lms-sync job: removes expired launch nonces, then runs the completion check. Returns a one-line summary. */
export async function runLmsJob(): Promise<string> {
  await sqlQuery("DELETE FROM lti_nonces WHERE expires_at < now()").catch((e) => console.error("[lms-sync] nonce cleanup:", (e as Error).message));
  const r = await runLmsSync();
  return `${r.issued} issued, ${r.failed} failed, ${r.courses} courses checked${r.errors ? `, ${r.errors} errors` : ""}`;
}
