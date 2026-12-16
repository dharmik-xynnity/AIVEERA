import { getDb } from "@/lib/db/store";
import type { CanvasDesign, Database, Organization, PlanId, PlatformTemplate } from "@/lib/types";
import type { LibraryItem } from "@/lib/certificate/library-types";
import { planTier } from "@/lib/services/plans";
export type { LibraryItem };

/**
 * Platform template library: designs curated by super administrators and offered to every organization.
 * Everything is stored in the database; nothing is copied from code at runtime.
 */

export const PLAN_ORDER: PlanId[] = ["free", "professional", "business", "enterprise"];

export function planRank(id: PlanId) {
  return Math.max(0, PLAN_ORDER.indexOf(id));
}

/** Uploaded images / backgrounds require a paid plan, so such designs can never be offered below Professional. */
export function usesUploadedImages(c: CanvasDesign) {
  return Boolean(c.backgroundImage) || c.elements.some((e) => e.type === "image" && e.src && e.source !== "library");
}

export function effectiveMinPlan(c: CanvasDesign, requested: PlanId): PlanId {
  return usesUploadedImages(c) && planRank(requested) < planRank("professional") ? "professional" : requested;
}

/**
 * Database view for the template library. The library lives entirely in PostgreSQL (`platform_templates`);
 * default designs are loaded by db/postgres/009_seed_platform_templates.sql and managed in Admin → Template library.
 */
export async function libraryDb(): Promise<Database> {
  return await getDb();
}

export function sortLibrary<T extends Pick<PlatformTemplate, "featured" | "sortOrder" | "name">>(list: T[]) {
  return [...list].sort((a, b) => Number(b.featured) - Number(a.featured) || a.sortOrder - b.sortOrder || a.name.localeCompare(b.name));
}


const NEW_DAYS = 21;

/** Published designs as seen by one organization (locked when its plan is below the design's minimum plan). */
export function libraryForOrg(db: Database, org: Pick<Organization, "planId">): LibraryItem[] {
  const now = Date.now();
  return sortLibrary((db.platformTemplates ?? []).filter((t) => t.status === "published")).map((t) => ({
    id: t.id, name: t.name, description: t.description, category: t.category, type: t.type, featured: t.featured,
    isNew: !t.builtinKey && Boolean(t.publishedAt) && now - Date.parse(t.publishedAt!) < NEW_DAYS * 864e5,
    locked: planTier(db, org.planId) < planRank(t.minPlan),
    minPlanName: db.plans.find((p) => p.id === t.minPlan)?.name ?? t.minPlan,
    canvas: t.canvas,
  }));
}

/** Library view for administrators (all published designs, nothing locked) — used as starting points in the editor. */
export function libraryForAdmin(db: Database): LibraryItem[] {
  return libraryForOrg(db, { planId: "enterprise" });
}

export function platformTemplateSnapshot(t: PlatformTemplate) {
  return {
    name: t.name, description: t.description, category: t.category, type: t.type, status: t.status, minPlan: t.minPlan,
    featured: t.featured, version: t.version, elements: t.canvas.elements.length, page: `${t.canvas.width}×${t.canvas.height}`,
  };
}
