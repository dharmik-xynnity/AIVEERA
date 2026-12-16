import { getTr } from "@/lib/i18n/server";
import { requireSuperAdmin } from "@/lib/auth/session";
import { DEFAULT_DESIGN } from "@/lib/defaults";
import { blankCanvas } from "@/lib/certificate/canvas-core";
import { libraryDb } from "@/lib/services/template-library";
import { TemplateEditor } from "@/app/app/templates/editor/TemplateEditor";
import { savePlatformTemplateDesignAction } from "../actions";
import { adminEditorContext } from "../editor-context";

export async function generateMetadata() {
  return { title: (await getTr())("New library template") };
}

export default async function NewLibraryTemplate({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  await requireSuperAdmin();
  const sp = await searchParams;
  const db = await libraryDb();
  const from = sp.from ? db.platformTemplates?.find((t) => t.id === sp.from) : null;
  return (
    <TemplateEditor
      initial={{ name: from ? `${from.name} (variant)` : "Untitled library template", type: from?.type ?? "course-completion", description: "", design: { ...DEFAULT_DESIGN } }}
      initialCanvas={from ? structuredClone(from.canvas) : blankCanvas()}
      saveHandler={savePlatformTemplateDesignAction}
      {...adminEditorContext(db)}
    />
  );
}
