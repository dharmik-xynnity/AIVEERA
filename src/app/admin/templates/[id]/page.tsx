import { getTr } from "@/lib/i18n/server";
import { notFound } from "next/navigation";
import { requireSuperAdmin } from "@/lib/auth/session";
import { DEFAULT_DESIGN } from "@/lib/defaults";
import { libraryDb } from "@/lib/services/template-library";
import { TemplateEditor } from "@/app/app/templates/editor/TemplateEditor";
import { savePlatformTemplateDesignAction } from "../actions";
import { adminEditorContext } from "../editor-context";

export async function generateMetadata() {
  return { title: (await getTr())("Edit library template") };
}

export default async function EditLibraryTemplate({ params }: { params: Promise<{ id: string }> }) {
  const tr = await getTr();
  await requireSuperAdmin();
  const { id } = await params;
  const db = await libraryDb();
  const t = db.platformTemplates?.find((x) => x.id === id);
  if (!t) notFound();
  return (
    <TemplateEditor
      key={t.id}
      initial={{ id: t.id, name: t.name, type: t.type, description: t.description, design: { ...DEFAULT_DESIGN, canvas: t.canvas } }}
      initialCanvas={structuredClone(t.canvas)}
      saveHandler={savePlatformTemplateDesignAction}
      {...adminEditorContext(db)}
      badge={t.status === "published" ? tr("Library · Published") : t.status === "draft" ? tr("Library · Draft") : tr("Library · Archived")}
    />
  );
}
