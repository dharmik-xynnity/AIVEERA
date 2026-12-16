"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { assertSuperAdmin } from "@/lib/auth/session";
import { getDb, mutate } from "@/lib/db/store";
import { newId } from "@/lib/crypto";
import { actorContext, recordAudit } from "@/lib/services/audit";
import { canvasSchema } from "@/lib/certificate/design-schema";
import { normalizeLibraryElements } from "@/lib/certificate/library-render";
import { LIBRARY_CATEGORIES } from "@/lib/certificate/library-types";
import { effectiveMinPlan, platformTemplateSnapshot, PLAN_ORDER } from "@/lib/services/template-library";
import type { CanvasDesign, PlanId, PlatformTemplate } from "@/lib/types";
import type { ActionState } from "@/components/ui/client";

async function admin() {
  const s = await assertSuperAdmin();
  return { s, ctx: { ...(await actorContext(s.user)), organizationId: null } };
}

function refresh(id?: string) {
  revalidatePath("/admin/templates");
  if (id) revalidatePath(`/admin/templates/${id}`);
  revalidatePath("/app/templates", "layout");
}

/** Saves a design from the Studio (create or update). New templates start as drafts. */
export async function savePlatformTemplateDesignAction(payload: { id?: string; name: string; type: string; description: string; canvas: unknown }): Promise<{ ok?: boolean; id?: string; error?: string }> {
  let a;
  try {
    a = await admin();
  } catch (e) {
    return { error: (e as Error).message };
  }
  const name = String(payload.name ?? "").trim().slice(0, 120);
  if (name.length < 2) return { error: "Template name is required." };
  const parsed = canvasSchema.safeParse(payload.canvas);
  if (!parsed.success) {
    const i = parsed.error.issues[0];
    return { error: `Invalid design (${i?.path.join(".")}): ${i?.message}` };
  }
  const canvas = parsed.data as CanvasDesign;
  const libErr = await normalizeLibraryElements(canvas.elements);
  if (libErr) return { error: libErr };
  if (JSON.stringify(canvas).length > 7_500_000) return { error: "Design is too large — remove or compress some images." };
  const db = await getDb();
  const type = db.categories.some((c) => c.slug === payload.type) ? payload.type : "course-completion";
  try {
    const id = await mutate((d) => {
      d.platformTemplates ??= [];
      const now = new Date().toISOString();
      if (payload.id) {
        const t = d.platformTemplates.find((x) => x.id === payload.id);
        if (!t) throw new Error("Library template not found");
        const prev = platformTemplateSnapshot(t);
        Object.assign(t, { name, type, description: String(payload.description ?? t.description).slice(0, 300), canvas, version: t.version + 1, updatedAt: now });
        t.minPlan = effectiveMinPlan(canvas, t.minPlan);
        recordAudit(d, a.ctx, { action: "platform_template.updated", entityType: "platform_template", entityId: t.id, previousValue: prev, newValue: platformTemplateSnapshot(t) });
        return t.id;
      }
      const t: PlatformTemplate = {
        id: newId("ptl"), name, description: String(payload.description ?? "").slice(0, 300), category: "Classic", type, status: "draft",
        minPlan: effectiveMinPlan(canvas, "free"), featured: false, sortOrder: d.platformTemplates.reduce((m, x) => Math.max(m, x.sortOrder), 0) + 10,
        canvas, builtinKey: null, version: 1, createdBy: a.s.user.id, createdAt: now, updatedAt: now, publishedAt: null,
      };
      d.platformTemplates.push(t);
      recordAudit(d, a.ctx, { action: "platform_template.created", entityType: "platform_template", entityId: t.id, newValue: platformTemplateSnapshot(t) });
      return t.id;
    });
    refresh(id);
    return { ok: true, id };
  } catch (e) {
    return { error: (e as Error).message };
  }
}

const settingsSchema = z.object({
  name: z.string().trim().min(2, "Name is required").max(120),
  description: z.string().trim().max(300).default(""),
  category: z.string().trim().min(2).max(40),
  type: z.string().trim().min(2).max(60),
  minPlan: z.enum(PLAN_ORDER as [PlanId, ...PlanId[]]),
  featured: z.boolean(),
});

export async function updatePlatformTemplateSettingsAction(id: string, _prev: ActionState, form: FormData): Promise<ActionState> {
  const a = await admin();
  const parsed = settingsSchema.safeParse({
    name: form.get("name"), description: form.get("description") ?? "", category: form.get("category"), type: form.get("type"),
    minPlan: form.get("minPlan"), featured: form.get("featured") === "on",
  });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Check the form." };
  const v = parsed.data;
  if (!LIBRARY_CATEGORIES.includes(v.category) && !/^[\w &-]+$/.test(v.category)) return { error: "Category may only contain letters, numbers, spaces and dashes." };
  let note = "";
  const ok = await mutate((d) => {
    const t = d.platformTemplates?.find((x) => x.id === id);
    if (!t) return false;
    const prev = platformTemplateSnapshot(t);
    const minPlan = effectiveMinPlan(t.canvas, v.minPlan);
    if (minPlan !== v.minPlan) note = " Designs with uploaded images are limited to Professional plans and above.";
    Object.assign(t, { ...v, minPlan, updatedAt: new Date().toISOString() });
    recordAudit(d, a.ctx, { action: "platform_template.settings_updated", entityType: "platform_template", entityId: t.id, previousValue: prev, newValue: platformTemplateSnapshot(t) });
    return true;
  });
  if (!ok) return { error: "Library template not found." };
  refresh(id);
  return { ok: true, message: `Settings saved.${note}` };
}

export async function setPlatformTemplateStatusAction(id: string, status: PlatformTemplate["status"]): Promise<ActionState> {
  const a = await admin();
  const ok = await mutate((d) => {
    const t = d.platformTemplates?.find((x) => x.id === id);
    if (!t) return false;
    const prev = platformTemplateSnapshot(t);
    t.status = status;
    t.updatedAt = new Date().toISOString();
    if (status === "published" && !t.publishedAt) t.publishedAt = t.updatedAt;
    const action = status === "published" ? "platform_template.published" : status === "archived" ? "platform_template.archived" : "platform_template.unpublished";
    recordAudit(d, a.ctx, { action, entityType: "platform_template", entityId: t.id, previousValue: prev, newValue: platformTemplateSnapshot(t) });
    return true;
  });
  if (!ok) return { error: "Library template not found." };
  refresh(id);
  return { ok: true, message: status === "published" ? "Published — now visible to every organization." : status === "archived" ? "Archived." : "Moved back to draft." };
}

export async function duplicatePlatformTemplateAction(id: string): Promise<ActionState> {
  const a = await admin();
  const newIdValue = await mutate((d) => {
    const t = d.platformTemplates?.find((x) => x.id === id);
    if (!t) return null;
    const now = new Date().toISOString();
    const copy: PlatformTemplate = {
      ...structuredClone(t), id: newId("ptl"), name: `${t.name} (copy)`.slice(0, 120), status: "draft", featured: false, builtinKey: null,
      version: 1, createdBy: a.s.user.id, createdAt: now, updatedAt: now, publishedAt: null, sortOrder: t.sortOrder + 1,
    };
    d.platformTemplates!.push(copy);
    recordAudit(d, a.ctx, { action: "platform_template.duplicated", entityType: "platform_template", entityId: copy.id, newValue: { ...platformTemplateSnapshot(copy), source: t.id } });
    return copy.id;
  });
  if (!newIdValue) return { error: "Library template not found." };
  refresh();
  return { ok: true, message: "Duplicated as a draft.", data: { id: newIdValue } };
}

export async function deletePlatformTemplateAction(id: string): Promise<ActionState> {
  const a = await admin();
  const res = await mutate((d) => {
    const i = d.platformTemplates?.findIndex((x) => x.id === id) ?? -1;
    if (i < 0) return "missing";
    const t = d.platformTemplates![i];
    if (t.status !== "archived") return "not-archived";
    d.platformTemplates!.splice(i, 1);
    recordAudit(d, a.ctx, { action: "platform_template.deleted", entityType: "platform_template", entityId: t.id, previousValue: platformTemplateSnapshot(t) });
    return "ok";
  });
  if (res === "missing") return { error: "Library template not found." };
  if (res === "not-archived") return { error: "Archive the template before deleting it." };
  refresh();
  return { ok: true, message: "Deleted. Organizations that already copied it keep their own copy." };
}
