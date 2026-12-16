"use server";

import { BULK_FIELDS } from "@/lib/bulk-fields";
import { auditActionCounts, auditEvent, auditLogs, lookupsOf, verificationStats, type LogScope } from "@/lib/db/logs";
import { effectiveStatus, isIssued } from "@/lib/certificate/status";
import { pageFormat } from "@/lib/certificate/library-types";
import { auditFiltersFromParams } from "@/lib/services/audit-query";
import type { AuditLog, Database } from "@/lib/types";
import { countryName } from "@/lib/services/countries";
import { TRANSLATION_LANGUAGES } from "./features";
import { imagePartFromDataUrl } from "./image";
import { AiError } from "./providers";
import { maskEmail, oneOf, requireText, runAiFeature, str, strList, type AiResult } from "./run";

/*
 * Server actions for the AI features. Each one sends the agent only the data its task needs
 * (no recipient emails, masked reporter emails, aggregates instead of records) and validates the reply.
 */

const json = (v: unknown) => JSON.stringify(v);
const day = (iso: string | null | undefined) => (iso ? iso.slice(0, 10) : null);

// ============================================================================================ 2 · certificate wording
export interface WritingContext {
  type?: string;
  title?: string;
  courseName?: string;
  courseDuration?: string;
  grade?: string;
  credentialLevel?: string;
  organization?: string;
}

export async function writeCertificateTextAction(input: {
  field: "title" | "description";
  instruction: string;
  current: string;
  context: WritingContext;
}): Promise<AiResult<{ text: string }>> {
  const field = input.field === "title" ? "title" : "description";
  const instruction = String(input.instruction ?? "").trim().slice(0, 300) || "Write it";
  const context = Object.fromEntries(Object.entries(input.context ?? {}).filter(([, v]) => typeof v === "string" && v.trim()).map(([k, v]) => [k, String(v).slice(0, 200)]));
  return runAiFeature({
    agent: "certificate-writer",
    permission: "certificates.create",
    build: ({ db, org }) => {
      const typeName = context.type ? db.categories.find((c) => c.slug === context.type)?.name ?? context.type : undefined;
      return {
        messages: [{
          role: "user",
          content: json({ field, instruction, current: String(input.current ?? "").slice(0, 1000), context: { ...context, type: typeName, organization: org?.name } }),
        }],
      };
    },
    parse: (r) => {
      const text = requireText(r.text, field === "title" ? 160 : 1000, "any wording").replace(/^["“]|["”]$/g, "");
      return { text };
    },
    metadata: () => ({ field }),
  });
}

// ============================================================================================ 10 · translate design
export async function translateDesignAction(input: { language: string; texts: { id: string; text: string }[] }): Promise<AiResult<{ texts: { id: string; text: string }[]; kept: number }>> {
  const language = TRANSLATION_LANGUAGES.find((l) => l === input.language);
  if (!language) return { ok: false, error: "Choose a supported language." };
  const texts = (Array.isArray(input.texts) ? input.texts : [])
    .filter((t) => t && typeof t.id === "string" && typeof t.text === "string" && t.text.trim())
    .slice(0, 150)
    .map((t) => ({ id: t.id.slice(0, 40), text: t.text.slice(0, 2000) }));
  if (!texts.length) return { ok: false, error: "This design has no text to translate." };
  const tokens = (s: string) => (s.match(/\{\{[a-zA-Z]+\}\}/g) ?? []).sort().join(",");
  return runAiFeature({
    agent: "design-translator",
    permission: "templates.manage",
    build: () => ({ messages: [{ role: "user", content: json({ language, texts }) }] }),
    parse: (r) => {
      const out = Array.isArray(r.texts) ? (r.texts as { id?: unknown; text?: unknown }[]) : [];
      const byId = new Map(out.filter((t) => typeof t?.id === "string" && typeof t?.text === "string").map((t) => [t.id as string, String(t.text).slice(0, 2000)]));
      let kept = 0;
      const result = texts.map((t) => {
        const next = byId.get(t.id);
        // a translation that lost or added a dynamic field would break issued certificates — keep the original
        if (!next || tokens(next) !== tokens(t.text)) { kept += 1; return t; }
        return { id: t.id, text: next };
      });
      if (kept === texts.length) throw new AiError("The translation could not be used. Try again.", "invalid_output");
      return { texts: result, kept };
    },
    metadata: (d) => ({ language, texts: texts.length, kept: d.kept }),
  });
}

// ============================================================================================ 12 · template tagging
export async function suggestTemplateDetailsAction(templateId: string): Promise<AiResult<{ name: string; description: string; category: string; type: string }>> {
  return runAiFeature({
    agent: "template-tagger",
    entity: { type: "platform_template", id: templateId },
    build: ({ db }) => {
      const t = (db.platformTemplates ?? []).find((x) => x.id === templateId);
      if (!t) throw new AiError("Template not found.", "bad_request");
      const words = t.canvas.elements.filter((e) => e.type === "text" && e.text).map((e) => e.text!.slice(0, 120)).slice(0, 40);
      const categories = [...new Set((db.platformTemplates ?? []).map((x) => x.category))].sort();
      return {
        messages: [{
          role: "user",
          content: json({
            currentName: t.name, currentDescription: t.description, page: pageFormat(t.canvas.width, t.canvas.height),
            colours: [t.canvas.background, ...new Set(t.canvas.elements.flatMap((e) => [e.color, e.fill, e.stroke, e.tint]).filter(Boolean))].slice(0, 8),
            texts: words, galleryCategories: categories, certificateTypes: db.categories.filter((c) => c.active).map((c) => ({ slug: c.slug, name: c.name })),
          }),
        }],
      };
    },
    parse: (r, { db }) => {
      const types = db.categories.filter((c) => c.active).map((c) => c.slug);
      return {
        name: requireText(r.name, 120, "a name"),
        description: str(r.description, 300),
        category: str(r.category, 60) || "General",
        type: types.includes(String(r.type)) ? String(r.type) : types[0] ?? "custom",
      };
    },
  });
}

// ============================================================================================ 3 · bulk column mapping
export async function suggestBulkMappingAction(input: { headers: string[]; rows: Record<string, string>[] }): Promise<AiResult<{ mapping: Partial<Record<string, string>>; notes: string[] }>> {
  const headers = (Array.isArray(input.headers) ? input.headers : []).filter((h) => typeof h === "string").slice(0, 80);
  if (!headers.length) return { ok: false, error: "The file has no columns." };
  const sample = (Array.isArray(input.rows) ? input.rows : []).slice(0, 5);
  const columns = headers.map((h) => ({
    header: h,
    samples: sample.map((r) => String(r?.[h] ?? "").trim()).filter(Boolean).slice(0, 3)
      .map((v) => (/@/.test(v) ? maskEmail(v) ?? "" : v.slice(0, 40))),
  }));
  return runAiFeature({
    agent: "bulk-mapper",
    permission: "certificates.create",
    build: () => ({
      messages: [{
        role: "user",
        content: json({ fields: BULK_FIELDS.map((f) => ({ key: f.key, label: f.label, required: f.required })), columns }),
      }],
    }),
    parse: (r) => {
      const raw = (r.mapping && typeof r.mapping === "object" ? r.mapping : {}) as Record<string, unknown>;
      const used = new Set<string>();
      const mapping: Partial<Record<string, string>> = {};
      for (const f of BULK_FIELDS) {
        const h = raw[f.key];
        if (typeof h === "string" && headers.includes(h) && !used.has(h)) {
          mapping[f.key] = h;
          used.add(h);
        }
      }
      if (!Object.keys(mapping).length) throw new AiError("The AI could not match any columns. Map them manually.", "invalid_output");
      return { mapping, notes: strList(r.notes, 6) };
    },
    metadata: (d) => ({ columns: headers.length, mapped: Object.keys(d.mapping).length }),
  });
}

// ============================================================================================ 4 · fraud triage
export interface FraudTriage {
  summary: string;
  credibility: "low" | "medium" | "high";
  signals: string[];
  relatedReportIds: string[];
  recommendedAction: string;
}

export async function triageFraudReportAction(reportId: string): Promise<AiResult<FraudTriage>> {
  return runAiFeature({
    agent: "fraud-triage",
    entity: { type: "fraud_report", id: reportId },
    build: async ({ db }) => {
      const report = db.fraudReports.find((r) => r.id === reportId);
      if (!report) throw new AiError("Report not found.", "bad_request");
      const cert = db.certificates.find((c) => c.certificateNumber === report.certificateNumber && isIssued(c));
      const org = cert ? db.organizations.find((o) => o.id === cert.organizationId) : null;
      const lookups = await lookupsOf(report.certificateNumber);
      const related = db.fraudReports.filter((r) => r.id !== report.id && (r.certificateNumber === report.certificateNumber || r.ipAddress === report.ipAddress));
      return {
        messages: [{
          role: "user",
          content: json({
            report: { id: report.id, reason: report.reason, details: report.details.slice(0, 2000), status: report.status, reporter: report.reporterName ? "named" : "anonymous", reporterEmail: maskEmail(report.reporterEmail), submittedAt: report.createdAt },
            certificate: cert
              ? { exists: true, status: effectiveStatus(cert), title: cert.title, type: cert.type, issuedAt: day(cert.issuedAt), expiresAt: day(cert.expiresAt), revocationReason: cert.revocationReason, issuer: { name: org?.name, verification: org?.verificationStatus, plan: org?.planId } }
              : { exists: false },
            verificationsLast30Days: lookups,
            relatedReports: related.slice(0, 10).map((r) => ({ id: r.id, certificateNumber: r.certificateNumber, reason: r.reason, status: r.status, sameNetwork: r.ipAddress === report.ipAddress, submittedAt: r.createdAt })),
          }),
        }],
      };
    },
    parse: (r, { db }) => {
      const ids = new Set(db.fraudReports.map((x) => x.id));
      return {
        summary: requireText(r.summary, 600, "a summary"),
        credibility: oneOf(r.credibility, ["low", "medium", "high"] as const, "medium"),
        signals: strList(r.signals, 8),
        relatedReportIds: strList(r.relatedReportIds, 10, 40).filter((id) => ids.has(id) && id !== reportId),
        recommendedAction: str(r.recommendedAction, 400),
      };
    },
  });
}

// ============================================================================================ 9 · organization review
export interface OrgReview {
  summary: string;
  checks: { label: string; status: "ok" | "warning" | "concern"; note: string }[];
  recommendation: "approve" | "request_more_info" | "reject";
  reason: string;
}

export async function reviewOrganizationAction(orgId: string): Promise<AiResult<OrgReview>> {
  return runAiFeature({
    agent: "org-reviewer",
    entity: { type: "organization", id: orgId },
    build: ({ db }) => {
      const o = db.organizations.find((x) => x.id === orgId);
      if (!o) throw new AiError("Organization not found.", "bad_request");
      const users = db.users.filter((u) => u.organizationId === o.id);
      return {
        messages: [{
          role: "user",
          content: json({
            organization: {
              name: o.name, website: o.website, contactEmail: o.email, phone: o.phone, address: o.address, country: countryName(db, o.country) || null,
              registrationNumber: o.registrationNumber, description: o.description.slice(0, 1500), registeredAt: day(o.createdAt), plan: o.planId,
            },
            users: users.map((u) => ({ role: u.role, emailDomain: u.email.split("@")[1] ?? null, emailVerified: u.emailVerified })),
          }),
        }],
      };
    },
    parse: (r) => ({
      summary: requireText(r.summary, 600, "a summary"),
      checks: (Array.isArray(r.checks) ? r.checks : []).slice(0, 12).map((c: Record<string, unknown>) => ({
        label: str(c?.label, 80), status: oneOf(c?.status, ["ok", "warning", "concern"] as const, "warning"), note: str(c?.note, 300),
      })).filter((c) => c.label),
      recommendation: oneOf(r.recommendation, ["approve", "request_more_info", "reject"] as const, "request_more_info"),
      reason: str(r.reason, 300),
    }),
  });
}

// ============================================================================================ 7 · audit explanations
export interface AuditExplanation {
  summary: string;
  highlights: string[];
  attention: string[];
}

function auditView(l: AuditLog, orgNames: Map<string, string>, withValues: boolean) {
  return {
    at: l.createdAt, actor: l.userName ?? "System / public visitor", action: l.action, entity: l.entityType, entityId: l.entityId,
    certificate: l.certificateNumber, organization: l.organizationId ? orgNames.get(l.organizationId) ?? null : "Platform",
    ...(withValues ? { before: l.previousValue, after: l.newValue, context: l.metadata } : {}),
  };
}

/** Whose events the caller may read: one organization's, or (platform administrators) everyone's. */
function logScope(scope: "org" | "admin", orgId: string | null, isPlatform: boolean): LogScope {
  if (scope === "admin") {
    if (!isPlatform) throw new AiError("Not authorized.", "bad_request");
    return null;
  }
  if (!orgId) throw new AiError("Not authorized.", "bad_request");
  return orgId;
}

export async function explainAuditEventAction(eventId: string, scope: "org" | "admin"): Promise<AiResult<AuditExplanation>> {
  return runAiFeature({
    agent: "audit-explainer",
    permission: "reports.view",
    entity: { type: "audit_log", id: eventId },
    build: async ({ db, org, isPlatform }) => {
      const log = (await auditEvent(logScope(scope, org?.id ?? null, isPlatform), eventId))?.log;
      if (!log) throw new AiError("Event not found.", "bad_request");
      const view = auditView(log, new Map(db.organizations.map((o) => [o.id, o.name])), true);
      return { messages: [{ role: "user", content: `Explain this one event.\n${json(view).slice(0, 30000)}` }] };
    },
    parse: (r) => ({ summary: requireText(r.summary, 800, "an explanation"), highlights: [], attention: [] }),
  });
}

export async function summarizeAuditAction(scope: "org" | "admin", sp: Record<string, string>): Promise<AiResult<AuditExplanation & { count: number }>> {
  let count = 0;
  return runAiFeature({
    agent: "audit-explainer",
    permission: "reports.view",
    build: async ({ db, org, isPlatform }) => {
      const params = { ...(sp ?? {}) };
      // default to the last 7 days when no date filter is applied
      if (!params.from && !params.to) params.from = new Date(Date.now() - 7 * 864e5).toISOString().slice(0, 10);
      const filters = auditFiltersFromParams(params);
      const readable = logScope(scope, org?.id ?? null, isPlatform);
      const [logs, byAction] = await Promise.all([auditLogs(readable, filters, { limit: 300 }), auditActionCounts(readable, filters)]);
      count = Object.values(byAction).reduce((a, b) => a + b, 0);
      if (!count) throw new AiError("There are no events to summarize for these filters.", "bad_request");
      const names = new Map(db.organizations.map((o) => [o.id, o.name]));
      const recent = logs.map((l) => auditView(l, names, false));
      return {
        messages: [{
          role: "user",
          content: `Summarize these events (${count} in total${count > 300 ? ", the 300 most recent are listed" : ""}; period from ${params.from ?? "the start"} to ${params.to ?? "now"}).\nCounts by action: ${json(byAction)}\nEvents:\n${json(recent).slice(0, 60000)}`,
        }],
      };
    },
    parse: (r) => ({
      summary: requireText(r.summary, 1000, "a summary"),
      highlights: strList(r.highlights, 8),
      attention: strList(r.attention, 8),
      count,
    }),
    metadata: () => ({ events: count, scope }),
  });
}

// ============================================================================================ 8 · email template writer
export async function writeEmailTemplateAction(input: {
  key: string;
  variant: "A" | "B";
  instruction: string;
  subject: string;
  body: string;
}): Promise<AiResult<{ subject: string; body: string; dropped: string[] }>> {
  const variant = input.variant === "B" ? "B" : "A";
  return runAiFeature({
    agent: "email-writer",
    entity: { type: "email_template", id: input.key },
    build: ({ db }) => {
      const t = db.emailTemplates.find((x) => x.key === input.key);
      if (!t) throw new AiError("Email template not found.", "bad_request");
      return {
        messages: [{
          role: "user",
          content: json({
            email: { key: t.key, name: t.name, purpose: t.description }, variables: t.variables, version: variant,
            instruction: String(input.instruction ?? "").slice(0, 400) || "Improve it",
            currentSubject: String(input.subject ?? t.subject).slice(0, 200), currentBody: String(input.body ?? t.body).slice(0, 5000),
            ...(variant === "B" ? { versionA: { subject: t.subject, body: t.body.slice(0, 3000) } } : {}),
          }),
        }],
      };
    },
    parse: (r, { db }) => {
      const t = db.emailTemplates.find((x) => x.key === input.key)!;
      const allowed = new Set(t.variables);
      const dropped: string[] = [];
      // remove any variable the template cannot fill, so recipients never see a raw {{tag}}
      const clean = (s: string) => s.replace(/\{\{\s*([a-zA-Z_]+)\s*\}\}/g, (whole, name: string) => {
        if (allowed.has(name)) return `{{${name}}}`;
        dropped.push(name);
        return "";
      });
      // a button whose link field was removed would render broken — drop the whole button line
      const tidy = (s: string) => s.replace(/[ \t]+([,.!?;:])/g, "$1").replace(/[ \t]{2,}/g, " ").replace(/[ \t]+$/gm, "").replace(/[,;:]\s*$/, "");
      const body = tidy(clean(requireText(r.body, 5000, "a body")).replace(/^[ \t]*\[\[[^|\]]*\|\s*\]\][ \t]*\n?/gm, "")).replace(/\n{3,}/g, "\n\n").trim();
      return { subject: tidy(clean(requireText(r.subject, 200, "a subject"))).trim(), body, dropped: [...new Set(dropped)] };
    },
    metadata: () => ({ variant }),
  });
}

// ============================================================================================ 6 · ask your data
function monthKey(iso: string) {
  return iso.slice(0, 7);
}

function count<T>(items: T[], key: (t: T) => string | null | undefined, top = 25) {
  const m = new Map<string, number>();
  for (const i of items) {
    const k = key(i);
    if (k) m.set(k, (m.get(k) ?? 0) + 1);
  }
  return Object.fromEntries([...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, top));
}

const pairs = (list: { name: string; value: number }[]) => Object.fromEntries(list.map((x) => [x.name, x.value]));

/** Aggregated, de-identified view of one organization's data (no recipient names or emails). */
async function orgDataSummary(db: Database, orgId: string) {
  const certs = db.certificates.filter((c) => c.organizationId === orgId);
  const issued = certs.filter((c) => isIssued(c));
  const v = await verificationStats(orgId, new Date(0));
  const templates = new Map(db.templates.filter((t) => t.organizationId === orgId).map((t) => [t.id, t.name]));
  const types = new Map(db.categories.map((c) => [c.slug, c.name]));
  const monthly: Record<string, { issued: number; verifications: number }> = {};
  for (const c of issued) (monthly[monthKey(c.issuedAt)] ??= { issued: 0, verifications: 0 }).issued += 1;
  for (const [month, n] of Object.entries(v.byMonth)) (monthly[month] ??= { issued: 0, verifications: 0 }).verifications += n;
  const byCourse: Record<string, { issued: number; verifications: number; revoked: number }> = {};
  for (const c of issued) {
    const k = c.courseName || c.title;
    const e = (byCourse[k] ??= { issued: 0, verifications: 0, revoked: 0 });
    e.issued += 1;
    e.verifications += c.verificationCount;
    if (c.status === "revoked") e.revoked += 1;
  }
  return {
    today: new Date().toISOString().slice(0, 10),
    certificates: {
      total: certs.length, drafts: certs.length - issued.length, issued: issued.length,
      byStatus: count(issued, (c) => effectiveStatus(c)),
      byType: count(issued, (c) => types.get(c.type) ?? c.type),
      byTemplate: count(issued, (c) => templates.get(c.templateId) ?? "Deleted template"),
      firstIssued: issued.map((c) => c.issuedAt).sort()[0]?.slice(0, 10) ?? null,
      expiringNext90Days: issued.filter((c) => c.expiresAt && Date.parse(c.expiresAt) > Date.now() && Date.parse(c.expiresAt) < Date.now() + 90 * 864e5).length,
    },
    byCourseOrTitle: Object.fromEntries(Object.entries(byCourse).sort((a, b) => b[1].issued - a[1].issued).slice(0, 40)),
    verifications: {
      total: v.total, byResult: pairs(v.byResult), byMethod: pairs(v.byMethod), byDevice: pairs(v.byDevice), byCountry: pairs(v.byCountry.slice(0, 15)),
    },
    monthly: Object.fromEntries(Object.entries(monthly).sort().slice(-24)),
  };
}

export async function askDataAction(question: string): Promise<AiResult<{ answer: string; figures: { label: string; value: string }[] }>> {
  const q = String(question ?? "").trim().slice(0, 500);
  if (q.length < 4) return { ok: false, error: "Ask a question about your certificates or verifications." };
  return runAiFeature({
    agent: "data-analyst",
    permission: "reports.view",
    build: async ({ db, org }) => ({
      messages: [{ role: "user", content: `Data:\n${json(await orgDataSummary(db, org!.id))}\n\nQuestion: ${q}` }],
    }),
    parse: (r) => ({
      answer: requireText(r.answer, 2000),
      figures: (Array.isArray(r.figures) ? r.figures : []).slice(0, 8)
        .map((f: Record<string, unknown>) => ({ label: str(f?.label, 80), value: str(typeof f?.value === "number" ? String(f.value) : f?.value, 60) }))
        .filter((f) => f.label && f.value),
    }),
    metadata: () => ({ questionLength: q.length }),
  });
}

// ============================================================================================ 5 · document check (public)
export interface DocumentCheck {
  isCertificate: boolean;
  certificateNumber: string | null;
  found: boolean;
  status: string | null;
  fields: { label: string; printed: string | null; official: string | null; match: "match" | "mismatch" | "unknown" }[];
  observations: string[];
}

const norm = (s: string | null | undefined) => (s ?? "").toLowerCase().normalize("NFKD").replace(/[^a-z0-9]/g, "");

export async function checkDocumentAction(input: { image: string }): Promise<AiResult<DocumentCheck>> {
  if (typeof input?.image !== "string" || input.image.length > 16_000_000) return { ok: false, error: "Upload an image or PDF of the certificate (max 10 MB)." };
  return runAiFeature({
    agent: "document-reader",
    // decoded only after the visitor's hourly limit has been checked
    build: async () => {
      const image = await imagePartFromDataUrl(input.image);
      return { messages: [{ role: "user", content: [image.part, { type: "text", text: "Read this certificate." }] }] };
    },
    parse: (r, { db }) => {
      const number = str(r.certificateNumber, 40).toUpperCase().replace(/\s+/g, "") || null;
      const cert = number ? db.certificates.find((c) => c.certificateNumber === number && isIssued(c)) : undefined;
      const org = cert ? db.organizations.find((o) => o.id === cert.organizationId) : undefined;
      const compare = (label: string, printed: string | null, official: string | null): DocumentCheck["fields"][number] => ({
        label, printed, official: cert ? official : null,
        match: !cert || !printed || !official ? "unknown" : norm(printed) === norm(official) || norm(official).includes(norm(printed)) ? "match" : "mismatch",
      });
      const printed = (k: string, max = 160) => str(r[k], max) || null;
      return {
        isCertificate: r.isCertificate !== false,
        certificateNumber: number,
        found: Boolean(cert),
        status: cert ? effectiveStatus(cert) : null,
        fields: [
          compare("Recipient", printed("recipientName"), cert?.recipientName ?? null),
          compare("Title", printed("title"), cert?.title ?? null),
          compare("Issued by", printed("organization"), org?.name ?? null),
          compare("Issue date", printed("issueDate", 10), day(cert?.issuedAt)),
          compare("Expiry date", printed("expiryDate", 10), day(cert?.expiresAt)),
        ],
        observations: strList(r.observations, 5, 200),
      };
    },
  });
}

// ============================================================================================ 11 · verification assistant (public)
export async function askVerificationAssistantAction(input: {
  certificateNumber: string;
  question: string;
  history: { question: string; answer: string }[];
}): Promise<AiResult<{ answer: string }>> {
  const q = String(input?.question ?? "").trim().slice(0, 400);
  if (q.length < 2) return { ok: false, error: "Type a question." };
  return runAiFeature({
    agent: "verification-assistant",
    build: ({ db }) => {
      const cert = db.certificates.find((c) => c.certificateNumber === String(input.certificateNumber).toUpperCase() && isIssued(c));
      const org = cert ? db.organizations.find((o) => o.id === cert.organizationId) : undefined;
      const showReason = cert?.status === "revoked" && cert.revocationPublic && (org?.settings.publicRevocationReason ?? true);
      // the same facts the public verification page shows
      const facts = cert
        ? {
            certificateId: cert.certificateNumber, status: effectiveStatus(cert), recipient: cert.recipientName, title: cert.title,
            course: cert.courseName, issuedBy: org?.name, issuerVerified: org?.verificationStatus === "verified",
            issuedOn: day(cert.issuedAt), expiresOn: day(cert.expiresAt), revokedOn: day(cert.revokedAt),
            revocationReason: showReason ? cert.revocationReason : null, verificationUrl: cert.verificationUrl,
          }
        : { certificateId: String(input.certificateNumber).slice(0, 40), status: "not_found" };
      const history = (Array.isArray(input.history) ? input.history : []).slice(-4).flatMap((h) => [
        { role: "user" as const, content: String(h.question).slice(0, 400) },
        { role: "assistant" as const, content: json({ answer: String(h.answer).slice(0, 800) }) },
      ]);
      return { messages: [...history, { role: "user", content: `Certificate facts: ${json(facts)}\n\nQuestion: ${q}` }] };
    },
    parse: (r) => ({ answer: requireText(r.answer, 1200) }),
  });
}
