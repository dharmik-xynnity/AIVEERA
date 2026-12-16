import type { Database, Organization } from "@/lib/types";
import { hasFeature } from "@/lib/services/plans";
import { libraryForOrg } from "@/lib/services/template-library";
import { agentAvailable } from "@/lib/ai/agents";
import { STUDIO_AGENTS } from "@/lib/ai/studio-designer";
import { orgSignatories } from "@/lib/services/signatures";

/** Everything the Studio needs about the organization, including the platform template library it may use. */
export function editorContext(db: Database, org: Organization) {
  return {
    categories: db.categories.filter((c) => c.active).map((c) => ({ slug: c.slug, name: c.name })),
    org: { name: org.name, logo: org.logo, brand: [org.branding.primaryColor, org.branding.accentColor] },
    advanced: hasFeature(db, org, "advanced_templates"),
    library: libraryForOrg(db, org),
    /** AI design assistant is configured and switched on (Admin → AI configuration) */
    ai: agentAvailable(db, STUDIO_AGENTS.designer),
    /** design importer (rebuild an uploaded certificate) is configured */
    aiImport: agentAvailable(db, STUDIO_AGENTS.importer),
    aiTranslate: agentAvailable(db, "design-translator"),
    /** signatories that signature slots can be bound to (AV-77) */
    signatories: orgSignatories(db, org.id).map((s) => ({ id: s.id, name: s.name, designation: s.designation, active: s.active })),
  };
}
