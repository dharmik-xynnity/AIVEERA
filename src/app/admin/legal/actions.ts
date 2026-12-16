"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { assertSuperAdmin } from "@/lib/auth/session";
import { mutate } from "@/lib/db/store";
import { actorContext, recordAudit } from "@/lib/services/audit";
import { deleteLegalDraft, getLegalDocument, legalDraftSchema, publishLegalDocument, saveLegalDraft } from "@/lib/services/legal";
import type { ActionState } from "@/components/ui/client";

async function admin() {
  const s = await assertSuperAdmin();
  return { user: s.user, ctx: { ...(await actorContext(s.user)), organizationId: null } };
}

function refresh() {
  revalidatePath("/admin/legal", "layout");
  revalidatePath("/terms");
  revalidatePath("/privacy");
  revalidatePath("/register");
  revalidatePath("/app", "layout");
}

/** Saves a draft (new when `id` is null). `intent=publish` saves and publishes in one step. */
export async function saveLegalDraftAction(id: string | null, _: ActionState, fd: FormData): Promise<ActionState> {
  let target: string | null = null;
  try {
    const { user, ctx } = await admin();
    const parsed = legalDraftSchema.safeParse({
      kind: fd.get("kind"),
      version: fd.get("version"),
      title: fd.get("title"),
      content: fd.get("content"),
      changeSummary: fd.get("changeSummary") ?? "",
      requiresAcceptance: fd.get("requiresAcceptance") === "on",
    });
    if (!parsed.success) {
      const fieldErrors: Record<string, string> = {};
      for (const issue of parsed.error.issues) fieldErrors[String(issue.path[0])] ??= issue.message;
      return { error: "Please fix the highlighted fields.", fieldErrors };
    }
    const saved = await saveLegalDraft(id, parsed.data, user.id);
    if (!saved.ok) return { error: saved.error, fieldErrors: saved.field ? { [saved.field]: saved.error } : undefined };
    const doc = saved.document;
    await mutate((d) => recordAudit(d, ctx, {
      action: id ? "legal.draft_updated" : "legal.draft_created", entityType: "legal_document", entityId: doc.id,
      newValue: { kind: doc.kind, version: doc.version, title: doc.title, requiresAcceptance: doc.requiresAcceptance },
    }));
    if (fd.get("intent") === "publish") {
      const published = await publishLegalDocument(doc.id, user.id);
      if (!published.ok) return { error: published.error };
      await mutate((d) => recordAudit(d, ctx, {
        action: "legal.published", entityType: "legal_document", entityId: doc.id,
        previousValue: published.previous ? { version: published.previous.version } : null,
        newValue: { kind: doc.kind, version: doc.version, requiresAcceptance: doc.requiresAcceptance },
      }));
    }
    refresh();
    target = `/admin/legal/${doc.id}?saved=${fd.get("intent") === "publish" ? "published" : "draft"}`;
  } catch (e) {
    return { error: (e as Error).message };
  }
  redirect(target);
}

export async function publishLegalAction(id: string): Promise<ActionState> {
  try {
    const { user, ctx } = await admin();
    const result = await publishLegalDocument(id, user.id);
    if (!result.ok) return { error: result.error };
    await mutate((d) => recordAudit(d, ctx, {
      action: "legal.published", entityType: "legal_document", entityId: id,
      previousValue: result.previous ? { version: result.previous.version } : null,
      newValue: { kind: result.document.kind, version: result.document.version, requiresAcceptance: result.document.requiresAcceptance },
    }));
    refresh();
    return { ok: true, message: `Version ${result.document.version} is now live.` };
  } catch (e) {
    return { error: (e as Error).message };
  }
}

export async function deleteLegalDraftAction(id: string): Promise<ActionState> {
  try {
    const { ctx } = await admin();
    const doc = await getLegalDocument(id);
    if (!doc || !(await deleteLegalDraft(id))) return { error: "Only drafts can be deleted." };
    await mutate((d) => recordAudit(d, ctx, { action: "legal.draft_deleted", entityType: "legal_document", entityId: id, previousValue: { kind: doc.kind, version: doc.version } }));
    refresh();
    return { ok: true, message: "Draft deleted." };
  } catch (e) {
    return { error: (e as Error).message };
  }
}
