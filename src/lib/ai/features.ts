/**
 * Every AI feature in the application and the agent it runs (Admin → AI configuration).
 * Safe to import from client components: it holds labels only.
 */

export type AiAudience = "org" | "admin" | "org-or-admin" | "public";

export interface AiFeatureDef {
  /** agent key in ai_agents */
  agent: string;
  /** short name, used in usage and cost reports */
  short: string;
  /** where the feature appears, shown on the admin page */
  usedBy: string;
  audience: AiAudience;
  /** audit action recorded for each run (public features are not audited, they are rate-limited per visitor) */
  audit: string | null;
}

export const AI_FEATURES = [
  { agent: "studio-template-picker", short: "Design picker", usedBy: "Studio · AI design assistant (step 1: picks a library design)", audience: "org-or-admin", audit: "ai.design_assist" },
  { agent: "studio-designer", short: "Design request", usedBy: "Studio · AI design assistant (step 2: edits the design)", audience: "org-or-admin", audit: "ai.design_assist" },
  { agent: "studio-design-importer", short: "Design import", usedBy: "Studio · Import a design (needs a model that reads images)", audience: "org-or-admin", audit: "ai.design_import" },
  { agent: "design-translator", short: "Translation", usedBy: "Studio · Translate design", audience: "org-or-admin", audit: "ai.translate_design" },
  { agent: "certificate-writer", short: "Wording", usedBy: "Issue certificate & bulk issuance · Write with AI", audience: "org", audit: "ai.write_text" },
  { agent: "bulk-mapper", short: "Column mapping", usedBy: "Bulk issuance · Suggest column mapping", audience: "org", audit: "ai.bulk_mapping" },
  { agent: "data-analyst", short: "Data question", usedBy: "Analytics · Ask your data", audience: "org", audit: "ai.ask_data" },
  { agent: "audit-explainer", short: "Audit explanation", usedBy: "Audit log · Explain event & summarize activity", audience: "org-or-admin", audit: "ai.audit_explain" },
  { agent: "template-tagger", short: "Template tagging", usedBy: "Admin · Template library settings · Suggest details", audience: "admin", audit: "ai.tag_template" },
  { agent: "fraud-triage", short: "Fraud triage", usedBy: "Admin · Fraud reports · Analyze", audience: "admin", audit: "ai.fraud_triage" },
  { agent: "org-reviewer", short: "Organization review", usedBy: "Admin · Organization approval review", audience: "admin", audit: "ai.org_review" },
  { agent: "email-writer", short: "Email writing", usedBy: "Admin · Email templates · Write with AI", audience: "admin", audit: "ai.email_write" },
  { agent: "document-reader", short: "Document check", usedBy: "Public verify · Check a document (reads scans and photos; needs a model that reads images)", audience: "public", audit: null },
  { agent: "verification-assistant", short: "Verification assistant", usedBy: "Public verify · Ask about this certificate", audience: "public", audit: null },
] as const satisfies readonly AiFeatureDef[];

export type AiAgentKey = (typeof AI_FEATURES)[number]["agent"];

/** Audit actions that represent an AI run (counted toward the organization's daily limit and usage stats). */
export const AI_RUN_ACTIONS = new Set<string>(AI_FEATURES.flatMap((f) => (f.audit ? [f.audit] : [])));

/**
 * Languages offered by "Translate design". Non-Latin scripts print through the Noto fallbacks (see pdf-fonts.ts);
 */
export const TRANSLATION_LANGUAGES = [
  "English", "Spanish", "French", "German", "Italian", "Portuguese", "Dutch", "Polish", "Romanian", "Czech", "Swedish",
  "Norwegian", "Danish", "Finnish", "Turkish", "Indonesian", "Malay", "Filipino", "Swahili", "Vietnamese", "Greek",
  "Russian", "Ukrainian", "Hindi", "Marathi", "Bengali", "Tamil", "Telugu", "Gujarati", "Arabic", "Urdu", "Hebrew",
  "Thai", "Chinese (Simplified)", "Japanese", "Korean",
] as const;

export function featureFor(agent: AiAgentKey): AiFeatureDef {
  return AI_FEATURES.find((f) => f.agent === agent)!;
}
