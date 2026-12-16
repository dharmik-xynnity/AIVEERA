"use server";

import { revalidatePath } from "next/cache";
import { slotProblems } from "@/lib/services/signatures";
import { redirect } from "next/navigation";
import { assertOrgPermission } from "@/lib/auth/session";
import { getDb, mutate } from "@/lib/db/store";
import { newId } from "@/lib/crypto";
import { actorContext, recordAudit } from "@/lib/services/audit";
import { templateSnapshot } from "@/lib/audit-snapshots";
import { hasFeature } from "@/lib/services/plans";
import { normalizeLibraryElements } from "@/lib/certificate/library-render";
import type { TemplateDesign } from "@/lib/types";
import { designSchema } from "@/lib/certificate/design-schema";

export async function saveDesignAction(payload: { id?: string; name: string; type: string; description: string; design: unknown }): Promise<{ ok?: boolean; id?: string; error?: string }> {
  let s;
  try {
    s = await assertOrgPermission("templates.manage");
  } catch (e) {
    return { error: (e as Error).message };
  }
  const name = String(payload.name ?? "").trim().slice(0, 120);
  if (name.length < 2) return { error: "Template name is required." };
  const parsed = designSchema.safeParse(payload.design);
  if (!parsed.success) {
    const i = parsed.error.issues[0];
    return { error: `Invalid design (${i?.path.join(".")}): ${i?.message}` };
  }
  const design = parsed.data as TemplateDesign;
  if (JSON.stringify(design).length > 7_500_000) return { error: "Design is too large — remove or compress some images." };
  const db = await getDb();
  if (design.canvas) {
    const libErr = await normalizeLibraryElements(design.canvas.elements);
    if (libErr) return { error: libErr };
  }
  // built-in library artwork (icons, graphic shapes, emojis) is available on every plan; uploads are not
  const usesImages = Boolean(design.canvas?.backgroundImage) || Boolean(design.canvas?.elements.some((e) => e.type === "image" && e.src && e.source !== "library"));
  if (usesImages && !hasFeature(db, s.org, "advanced_templates")) return { error: "Uploaded images and backgrounds require the Professional plan." };
  if (!db.categories.some((c) => c.slug === payload.type)) return { error: "Choose a certificate type." };
  const slotError = slotProblems(db, s.org.id, design.canvas);
  if (slotError) return { error: slotError };
  const ctx = await actorContext(s.user);
  try {
    const id = await mutate((d) => {
      const now = new Date().toISOString();
      if (payload.id) {
        const t = d.templates.find((x) => x.id === payload.id && x.organizationId === s.org.id);
        if (!t) throw new Error("Template not found");
        const prev = { ...templateSnapshot(t), version: t.version };
        Object.assign(t, { name, type: payload.type, description: String(payload.description ?? "").slice(0, 300), design, version: t.version + 1, updatedAt: now });
        recordAudit(d, ctx, { action: "template.updated", entityType: "template", entityId: t.id, previousValue: prev, newValue: { ...templateSnapshot(t), version: t.version } });
        return t.id;
      }
      const t = { id: newId("tpl"), organizationId: s.org.id, name, type: payload.type, description: String(payload.description ?? "").slice(0, 300), status: "active" as const, design, version: 1, createdBy: s.user.id, createdAt: now, updatedAt: now };
      d.templates.push(t);
      recordAudit(d, ctx, { action: "template.created", entityType: "template", entityId: t.id, newValue: { ...templateSnapshot(t), version: 1 } });
      return t.id;
    });
    revalidatePath("/app/templates");
    return { ok: true, id };
  } catch (e) {
    return { error: (e as Error).message };
  }
}

export async function setTemplateStatusAction(id: string, status: "active" | "archived") {
  const s = await assertOrgPermission("templates.manage");
  const ctx = await actorContext(s.user);
  await mutate((d) => {
    const t = d.templates.find((x) => x.id === id && x.organizationId === s.org.id);
    if (!t) return;
    const prevStatus = t.status;
    t.status = status;
    t.updatedAt = new Date().toISOString();
    recordAudit(d, ctx, { action: status === "archived" ? "template.archived" : "template.updated", entityType: "template", entityId: id, previousValue: { name: t.name, status: prevStatus }, newValue: { name: t.name, status } });
  });
  revalidatePath("/app/templates");
}

export async function duplicateTemplateAction(id: string) {
  const s = await assertOrgPermission("templates.manage");
  const ctx = await actorContext(s.user);
  const newIdv = await mutate((d) => {
    const t = d.templates.find((x) => x.id === id && x.organizationId === s.org.id);
    if (!t) throw new Error("Template not found");
    const now = new Date().toISOString();
    const copy = { ...structuredClone(t), id: newId("tpl"), name: `${t.name} (copy)`, version: 1, createdBy: s.user.id, createdAt: now, updatedAt: now, status: "active" as const };
    d.templates.push(copy);
    recordAudit(d, ctx, { action: "template.created", entityType: "template", entityId: copy.id, newValue: { name: copy.name, duplicatedFrom: t.id } });
    return copy.id;
  });
  revalidatePath("/app/templates");
  redirect(`/app/templates/${newIdv}`);
}
