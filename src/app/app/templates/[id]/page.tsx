import { getTr } from "@/lib/i18n/server";
import { notFound } from "next/navigation";
import { requireOrgSession } from "@/lib/auth/session";
import { libraryDb } from "@/lib/services/template-library";
import { designToCanvas } from "@/lib/certificate/canvas-core";
import { TemplateEditor } from "../editor/TemplateEditor";
import { editorContext } from "../editor/load";

export async function generateMetadata() {
  return { title: (await getTr())("Edit template") };
}

export default async function EditTemplate({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { org } = await requireOrgSession("templates.manage");
  const db = await libraryDb();
  const t = db.templates.find((x) => x.id === id && x.organizationId === org.id);
  if (!t) notFound();
  return (
    <TemplateEditor
      key={t.id}
      initial={{ id: t.id, name: t.name, type: t.type, description: t.description, design: t.design }}
      initialCanvas={designToCanvas(t.design)}
      {...editorContext(db, org)}
    />
  );
}
