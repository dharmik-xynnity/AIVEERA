import type { Database } from "@/lib/types";
import { libraryForAdmin } from "@/lib/services/template-library";
import { agentAvailable } from "@/lib/ai/agents";
import { STUDIO_AGENTS } from "@/lib/ai/studio-designer";

/** Studio context for super administrators editing the platform library (no plan limits, neutral sample organization). */
export function adminEditorContext(db: Database) {
  return {
    categories: db.categories.filter((c) => c.active).map((c) => ({ slug: c.slug, name: c.name })),
    org: { name: "Your Organization", logo: null, brand: ["#1d4ed8", "#b8860b"] },
    advanced: true,
    library: libraryForAdmin(db),
    ai: agentAvailable(db, STUDIO_AGENTS.designer),
    aiImport: agentAvailable(db, STUDIO_AGENTS.importer),
    aiTranslate: agentAvailable(db, "design-translator"),
    backHref: "/admin/templates",
    backLabel: "Template library",
    editBase: "/admin/templates",
    badge: "Platform library",
  };
}
