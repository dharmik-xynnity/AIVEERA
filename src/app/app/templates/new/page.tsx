import { getTr } from "@/lib/i18n/server";
import { requireOrgSession } from "@/lib/auth/session";
import { DEFAULT_DESIGN } from "@/lib/defaults";
import { blankCanvas } from "@/lib/certificate/canvas-core";
import { libraryDb } from "@/lib/services/template-library";
import { TemplateEditor } from "../editor/TemplateEditor";
import { editorContext } from "../editor/load";

export async function generateMetadata() {
  return { title: (await getTr())("Design a template") };
}

export default async function NewTemplate({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  const { org } = await requireOrgSession("templates.manage");
  const db = await libraryDb();
  const ctx = editorContext(db, org);
  // start from a chosen library design (?from=<id>), otherwise from the first design available to this plan
  const chosen = ctx.library.find((t) => t.id === sp.from && !t.locked) ?? ctx.library.find((t) => !t.locked);
  const type = chosen && ctx.categories.some((c) => c.slug === chosen.type) ? chosen.type : "course-completion";
  return (
    <TemplateEditor
      initial={{ name: sp.from && chosen ? chosen.name : "Untitled certificate", type, description: "", design: { ...DEFAULT_DESIGN } }}
      initialCanvas={chosen ? structuredClone(chosen.canvas) : blankCanvas()}
      {...ctx}
    />
  );
}
