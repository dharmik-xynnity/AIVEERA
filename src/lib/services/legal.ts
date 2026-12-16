import { z } from "zod";
import { newId } from "@/lib/crypto";
import { sqlQuery, sqlTransaction } from "@/lib/db/postgres";
import type { ClientInfo } from "@/lib/security";

/**
 * Terms & Conditions and Privacy Policy (033_legal_documents.sql).
 *
 * Each kind has versions: drafts the platform administrator edits, one published (current) version and archived
 * (superseded) ones. A published terms version with `requiresAcceptance` must be accepted by every organization user:
 * at registration, on an invitation, or in the modal shown in the console. A correction published without
 * `requiresAcceptance` becomes the current text, but users who accepted an earlier version are not asked again.
 */

export type LegalKind = "terms" | "privacy";
export type LegalStatus = "draft" | "published" | "archived";
export type AcceptanceSource = "registration" | "prompt" | "invite";

export const LEGAL_KINDS: { kind: LegalKind; label: string; path: string }[] = [
  { kind: "terms", label: "Terms & Conditions", path: "/terms" },
  { kind: "privacy", label: "Privacy Policy", path: "/privacy" },
];

export interface LegalDocument {
  id: string;
  kind: LegalKind;
  version: string;
  title: string;
  content: string;
  changeSummary: string;
  status: LegalStatus;
  requiresAcceptance: boolean;
  publishedAt: string | null;
  publishedBy: string | null;
  createdBy: string | null;
  createdAt: string;
  updatedAt: string;
}

export const legalKindSchema = z.enum(["terms", "privacy"]);

export const legalDraftSchema = z.object({
  kind: legalKindSchema,
  version: z.string().trim().min(1, "Enter a version, e.g. 2.0").max(40, "Keep the version under 40 characters").regex(/^[\w.\- ]+$/, "Use letters, numbers, dots, dashes or spaces"),
  title: z.string().trim().min(2, "Enter a title").max(160),
  content: z.string().trim().min(20, "Write the document (at least a few sentences)").max(200_000, "The document is too long"),
  changeSummary: z.string().trim().max(2000).default(""),
  requiresAcceptance: z.boolean().default(true),
});
export type LegalDraftInput = z.infer<typeof legalDraftSchema>;

const iso = (v: unknown) => (v == null ? null : new Date(String(v instanceof Date ? v.toISOString() : v)).toISOString());

function toDocument(r: Record<string, unknown>): LegalDocument {
  return {
    id: String(r.id),
    kind: r.kind as LegalKind,
    version: String(r.version),
    title: String(r.title),
    content: String(r.content ?? ""),
    changeSummary: String(r.change_summary ?? ""),
    status: r.status as LegalStatus,
    requiresAcceptance: Boolean(r.requires_acceptance),
    publishedAt: iso(r.published_at),
    publishedBy: r.published_by ? String(r.published_by) : null,
    createdBy: r.created_by ? String(r.created_by) : null,
    createdAt: iso(r.created_at)!,
    updatedAt: iso(r.updated_at)!,
  };
}

/** Before `npm run db:migrate` has created the tables, reads answer "nothing published" instead of failing every page. */
function isMissingTable(error: unknown) {
  return (error as { code?: string } | null)?.code === "42P01";
}

async function tolerant<T>(fallback: T, run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (isMissingTable(error)) return fallback;
    throw error;
  }
}

/** Every version of a kind, newest first (drafts on top). */
export function listLegalDocuments(kind: LegalKind): Promise<LegalDocument[]> {
  return tolerant([], async () => {
    const res = await sqlQuery(
      `SELECT * FROM legal_documents WHERE kind = $1 AND deleted_at IS NULL
        ORDER BY (status = 'draft') DESC, published_at DESC NULLS LAST, created_at DESC`,
      [kind],
    );
    return res.rows.map(toDocument);
  });
}

export function getLegalDocument(id: string): Promise<LegalDocument | null> {
  return tolerant(null, async () => {
    const res = await sqlQuery("SELECT * FROM legal_documents WHERE id = $1 AND deleted_at IS NULL", [id]);
    return res.rows[0] ? toDocument(res.rows[0]) : null;
  });
}

/** The version of a kind shown to everyone: its published row. */
export function currentLegalDocument(kind: LegalKind): Promise<LegalDocument | null> {
  return tolerant(null, async () => {
    const res = await sqlQuery(
      "SELECT * FROM legal_documents WHERE kind = $1 AND status = 'published' AND deleted_at IS NULL ORDER BY published_at DESC LIMIT 1",
      [kind],
    );
    return res.rows[0] ? toDocument(res.rows[0]) : null;
  });
}

export interface PendingTerms {
  document: LegalDocument;
  /** True when the user accepted an earlier version: the modal then says the terms were updated. */
  isUpdate: boolean;
}

/**
 * The terms the user still has to accept, or null. The user is up to date when they accepted the newest version that
 * asks for acceptance, or any version published after it.
 */
export function pendingTermsFor(userId: string): Promise<PendingTerms | null> {
  return tolerant(null, async () => {
    const res = await sqlQuery<{ required_at: Date | null; accepted: boolean; accepted_any: boolean }>(
      `WITH req AS (
         SELECT published_at FROM legal_documents
          WHERE kind = 'terms' AND status <> 'draft' AND requires_acceptance AND deleted_at IS NULL
          ORDER BY published_at DESC LIMIT 1
       )
       SELECT (SELECT published_at FROM req) AS required_at,
              EXISTS (SELECT 1 FROM legal_acceptances a JOIN legal_documents d ON d.id = a.document_id
                       WHERE a.user_id = $1 AND d.kind = 'terms' AND d.published_at >= (SELECT published_at FROM req)) AS accepted,
              EXISTS (SELECT 1 FROM legal_acceptances a JOIN legal_documents d ON d.id = a.document_id
                       WHERE a.user_id = $1 AND d.kind = 'terms') AS accepted_any`,
      [userId],
    );
    const row = res.rows[0];
    if (!row?.required_at || row.accepted) return null;
    const document = await currentLegalDocument("terms");
    return document ? { document, isUpdate: row.accepted_any } : null;
  });
}

/**
 * Records that the user accepted a terms version. Only the current published version can be accepted; accepting it
 * twice is a no-op. Returns false when the version is no longer current (a newer one was published meanwhile).
 */
export async function acceptTerms(userId: string, documentId: string, source: AcceptanceSource, client: ClientInfo | null): Promise<boolean> {
  const current = await currentLegalDocument("terms");
  if (!current || current.id !== documentId) return false;
  await sqlQuery(
    `INSERT INTO legal_acceptances (id, user_id, document_id, source, ip_address, user_agent)
     VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT (user_id, document_id) DO NOTHING`,
    [newId("lga"), userId, documentId, source, client?.ip ?? null, client?.userAgent?.slice(0, 500) ?? null],
  );
  return true;
}

/** Number of distinct users who accepted each version, by document id. */
export function acceptanceCounts(ids: string[]): Promise<Map<string, number>> {
  return tolerant(new Map(), async () => {
    if (!ids.length) return new Map();
    const res = await sqlQuery<{ document_id: string; total: number }>(
      "SELECT document_id, count(*)::int AS total FROM legal_acceptances WHERE document_id = ANY($1) GROUP BY document_id",
      [ids],
    );
    return new Map(res.rows.map((r) => [r.document_id, Number(r.total)]));
  });
}

export interface LegalAcceptance {
  userId: string;
  source: AcceptanceSource;
  ipAddress: string | null;
  acceptedAt: string;
}

/** The most recent acceptances of a version (for the administrator's record). */
export function listAcceptances(documentId: string, limit = 100): Promise<LegalAcceptance[]> {
  return tolerant([], async () => {
    const res = await sqlQuery(
      "SELECT user_id, source, ip_address, accepted_at FROM legal_acceptances WHERE document_id = $1 ORDER BY accepted_at DESC LIMIT $2",
      [documentId, limit],
    );
    return res.rows.map((r) => ({ userId: String(r.user_id), source: r.source as AcceptanceSource, ipAddress: r.ip_address ?? null, acceptedAt: iso(r.accepted_at)! }));
  });
}

function isUniqueViolation(error: unknown) {
  return (error as { code?: string } | null)?.code === "23505";
}

/** Creates a draft, or updates one (`id`). Published and archived versions cannot be edited: create a new version. */
export async function saveLegalDraft(id: string | null, input: LegalDraftInput, userId: string): Promise<{ ok: true; document: LegalDocument } | { ok: false; error: string; field?: string }> {
  try {
    if (id) {
      const res = await sqlQuery(
        `UPDATE legal_documents SET version = $2, title = $3, content = $4, change_summary = $5, requires_acceptance = $6, updated_at = now()
          WHERE id = $1 AND status = 'draft' AND deleted_at IS NULL RETURNING *`,
        [id, input.version, input.title, input.content, input.changeSummary, input.requiresAcceptance],
      );
      if (!res.rows[0]) return { ok: false, error: "Only drafts can be edited. Create a new version instead." };
      return { ok: true, document: toDocument(res.rows[0]) };
    }
    const res = await sqlQuery(
      `INSERT INTO legal_documents (id, kind, version, title, content, change_summary, requires_acceptance, status, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, 'draft', $8) RETURNING *`,
      [newId("lgl"), input.kind, input.version, input.title, input.content, input.changeSummary, input.requiresAcceptance, userId],
    );
    return { ok: true, document: toDocument(res.rows[0]!) };
  } catch (error) {
    if (isUniqueViolation(error)) return { ok: false, error: `Version ${input.version} already exists. Use a new version number.`, field: "version" };
    throw error;
  }
}

/** Publishes a draft: it becomes the current version and the previous one is archived, in one transaction. */
export async function publishLegalDocument(id: string, userId: string): Promise<{ ok: true; document: LegalDocument; previous: LegalDocument | null } | { ok: false; error: string }> {
  return sqlTransaction(async (query) => {
    const found = await query("SELECT * FROM legal_documents WHERE id = $1 AND deleted_at IS NULL FOR UPDATE", [id]);
    const draft = found.rows[0] ? toDocument(found.rows[0]) : null;
    if (!draft) return { ok: false as const, error: "Document not found." };
    if (draft.status !== "draft") return { ok: false as const, error: "This version is already published." };
    // serialize publishing per kind, so two administrators cannot both leave a "published" row
    await query("SELECT pg_advisory_xact_lock(hashtext('legal_documents:' || $1))", [draft.kind]);
    const prev = await query(
      "UPDATE legal_documents SET status = 'archived', updated_at = now() WHERE kind = $1 AND status = 'published' AND deleted_at IS NULL RETURNING *",
      [draft.kind],
    );
    const res = await query(
      "UPDATE legal_documents SET status = 'published', published_at = clock_timestamp(), published_by = $2, updated_at = now() WHERE id = $1 RETURNING *",
      [id, userId],
    );
    return { ok: true as const, document: toDocument(res.rows[0]!), previous: prev.rows[0] ? toDocument(prev.rows[0]) : null };
  });
}

/** Deletes a draft (soft delete). Published versions are kept as the record of what users accepted. */
export async function deleteLegalDraft(id: string): Promise<boolean> {
  const res = await sqlQuery("UPDATE legal_documents SET deleted_at = now() WHERE id = $1 AND status = 'draft' AND deleted_at IS NULL", [id]);
  return (res.rowCount ?? 0) > 0;
}

/** Users who accepted the newest terms version that asks for acceptance, or a later one. Null when none asks. */
export function usersUpToDate(): Promise<Set<string> | null> {
  return tolerant(null, async () => {
    const res = await sqlQuery<{ user_id: string | null; has_req: boolean }>(
      `WITH req AS (
         SELECT published_at FROM legal_documents
          WHERE kind = 'terms' AND status <> 'draft' AND requires_acceptance AND deleted_at IS NULL
          ORDER BY published_at DESC LIMIT 1
       )
       SELECT DISTINCT a.user_id, true AS has_req FROM req
         LEFT JOIN legal_documents d ON d.kind = 'terms' AND d.deleted_at IS NULL AND d.published_at >= req.published_at
         LEFT JOIN legal_acceptances a ON a.document_id = d.id`,
    );
    if (!res.rows.length) return null;
    return new Set(res.rows.map((r) => r.user_id).filter((id): id is string => !!id));
  });
}
