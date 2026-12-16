import Papa from "papaparse";
import type { BulkJob, Database } from "@/lib/types";
import { getDb, mutate } from "@/lib/db/store";
import { newId } from "@/lib/crypto";
import { recordAudit, type ActorContext } from "./audit";
import { certificateInputSchema, createCertificateTx, publicCertificatePayload } from "./certificates";
import { dispatchWebhook } from "./webhooks";
import { requestBatchApprovalTx } from "./approvals";
import { notifyBatchSignatoriesTx } from "./signatures";

import { BULK_FIELDS, type BulkFieldKey } from "@/lib/bulk-fields";
export { BULK_FIELDS, type BulkFieldKey };

export async function parseUpload(file: File): Promise<{ headers: string[]; rows: Record<string, string>[] }> {
  const name = file.name.toLowerCase();
  if (name.endsWith(".csv") || file.type === "text/csv") {
    const text = await file.text();
    const res = Papa.parse<Record<string, string>>(text, { header: true, skipEmptyLines: "greedy", transformHeader: (h) => h.trim() });
    return { headers: res.meta.fields ?? [], rows: res.data.slice(0, 5000) };
  }
  if (name.endsWith(".xlsx")) {
    const ExcelJS = (await import("exceljs")).default;
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(await file.arrayBuffer());
    const ws = wb.worksheets[0];
    if (!ws) return { headers: [], rows: [] };
    const headers: string[] = [];
    ws.getRow(1).eachCell({ includeEmpty: false }, (cell, col) => (headers[col - 1] = String(cell.text ?? "").trim()));
    const rows: Record<string, string>[] = [];
    ws.eachRow((row, idx) => {
      if (idx === 1 || rows.length >= 5000) return;
      const rec: Record<string, string> = {};
      headers.forEach((h, i) => {
        const cell = row.getCell(i + 1);
        const v = cell.value;
        rec[h] = v instanceof Date ? v.toISOString().slice(0, 10) : String(cell.text ?? "").trim();
      });
      if (Object.values(rec).some(Boolean)) rows.push(rec);
    });
    return { headers: headers.filter(Boolean), rows };
  }
  throw new Error("Unsupported file type. Upload a .csv or .xlsx file.");
}

export function guessMapping(headers: string[]) {
  const map: Partial<Record<BulkFieldKey, string>> = {};
  for (const f of BULK_FIELDS) {
    const h = headers.find((x) => (f.aliases as readonly string[]).includes(x.toLowerCase().trim()));
    if (h) map[f.key] = h;
  }
  return map;
}

function normDate(v: string | undefined) {
  if (!v) return undefined;
  const s = v.trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  const m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(s);
  if (m) return `${m[3]}-${m[1].padStart(2, "0")}-${m[2].padStart(2, "0")}`;
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? s : d.toISOString().slice(0, 10);
}

export interface BulkDefaults {
  templateId: string;
  type: string;
  title: string;
  description: string;
  issuerName: string;
  issuerDesignation: string;
  issuedAt: string;
  expiresAt: string | null;
}

/** Validate rows + detect duplicates (within file and against existing certificates). */
export function validateRows(db: Database, orgId: string, rows: Record<string, string>[], mapping: Partial<Record<BulkFieldKey, string>>, defaults: BulkDefaults) {
  const seen = new Set<string>();
  return rows.map((row, i) => {
    const get = (k: BulkFieldKey) => (mapping[k] ? row[mapping[k]!]?.trim() : undefined) || undefined;
    const input = {
      templateId: defaults.templateId,
      type: defaults.type,
      recipientName: get("recipientName") ?? "",
      recipientEmail: get("recipientEmail") ?? null,
      recipientExternalId: get("recipientExternalId") ?? null,
      title: get("title") ?? defaults.title,
      description: get("description") ?? defaults.description,
      courseName: get("courseName") ?? defaults.title,
      courseDuration: get("courseDuration") ?? null,
      grade: get("grade") ?? null,
      credentialLevel: get("credentialLevel") ?? null,
      issuerName: defaults.issuerName,
      issuerDesignation: defaults.issuerDesignation,
      issuedAt: normDate(get("issuedAt")) ?? defaults.issuedAt,
      expiresAt: normDate(get("expiresAt")) ?? defaults.expiresAt,
      metadata: {},
    };
    const parsed = certificateInputSchema.safeParse(input);
    const errors = parsed.success ? [] : parsed.error.issues.map((x) => `${String(x.path[0])}: ${x.message}`);
    const dupKey = `${(input.recipientEmail ?? input.recipientName).toLowerCase()}|${input.title.toLowerCase()}|${input.issuedAt}`;
    let duplicate: string | null = null;
    if (seen.has(dupKey)) duplicate = "Duplicate row in file";
    else if (
      db.certificates.some(
        (c) => c.organizationId === orgId && c.status !== "replaced" &&
          (c.recipientEmail ?? c.recipientName).toLowerCase() === (input.recipientEmail ?? input.recipientName).toLowerCase() &&
          c.title.toLowerCase() === input.title.toLowerCase() && c.issuedAt === input.issuedAt,
      )
    )
      duplicate = "Certificate already exists for this recipient";
    seen.add(dupKey);
    return { row: i + 2, input, valid: parsed.success, errors, duplicate, data: parsed.success ? parsed.data : null };
  });
}

/**
 * Asynchronous bulk processing (SRS §18/§34): runs in background chunks; clients poll job status.
 * When the organization requires approval for this batch (AV-75), "issue" creates the certificates in pending_approval
 * and the whole batch is sent for approval once every row is processed.
 */
export async function startBulkJob(ctx: ActorContext, orgId: string, templateId: string, inputs: ReturnType<typeof validateRows>, opts: { issue: boolean; sendEmail: boolean; skipDuplicates: boolean }) {
  const usable = inputs.filter((r) => r.valid && !(opts.skipDuplicates && r.duplicate));
  const job: BulkJob = {
    id: newId("job"), organizationId: orgId, type: "bulk_issue", status: "queued", templateId, total: usable.length, processed: 0, succeeded: 0, failed: 0,
    errors: [], certificateIds: [], options: { issue: opts.issue, sendEmail: opts.sendEmail }, createdBy: ctx.user?.id ?? "api", createdAt: new Date().toISOString(), completedAt: null,
  };
  await mutate((d) => {
    d.jobs.unshift(job);
    recordAudit(d, ctx, { action: "bulk.started", entityType: "job", entityId: job.id, organizationId: orgId, metadata: { total: job.total, issue: opts.issue } });
  });

  const CHUNK = 25;
  let index = 0;
  const step = async () => {
    const slice = usable.slice(index, index + CHUNK);
    index += CHUNK;
    const issued: ReturnType<typeof publicCertificatePayload>[] = [];
    let awaiting = 0;
    await mutate((d) => {
      const j = d.jobs.find((x) => x.id === job.id)!;
      j.status = "processing";
      const org = d.organizations.find((o) => o.id === orgId)!;
      for (const r of slice) {
        try {
          const cert = createCertificateTx(d, ctx, org, r.data!, { issue: opts.issue, sendEmail: opts.sendEmail, batchId: job.id });
          j.certificateIds.push(cert.id);
          j.succeeded++;
          if (cert.status === "issued") issued.push(publicCertificatePayload(cert));
        } catch (e) {
          j.failed++;
          j.errors.push({ row: r.row, message: (e as Error).message });
        }
        j.processed++;
      }
      if (index >= usable.length) {
        j.status = j.succeeded === 0 && j.failed > 0 ? "failed" : "completed";
        j.completedAt = new Date().toISOString();
        recordAudit(d, ctx, { action: "bulk.completed", entityType: "job", entityId: j.id, organizationId: orgId, metadata: { succeeded: j.succeeded, failed: j.failed } });
        if (opts.issue) awaiting = requestBatchApprovalTx(d, ctx, org, j);
        if (opts.issue) notifyBatchSignatoriesTx(d, org, j.id);
      }
    });
    for (const p of issued) dispatchWebhook(orgId, "certificate.issued", p);
    if (awaiting) dispatchWebhook(orgId, "certificate.approval_requested", { batchId: job.id, certificates: awaiting, requestedAt: new Date().toISOString() });
    if (index < usable.length) setTimeout(() => void step(), 150);
  };
  setTimeout(() => void step(), 50);
  return job;
}

export async function getJob(orgId: string, id: string) {
  return (await getDb()).jobs.find((j) => j.id === id && j.organizationId === orgId) ?? null;
}
