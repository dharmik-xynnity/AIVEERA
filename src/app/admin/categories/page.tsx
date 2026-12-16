import { getTr } from "@/lib/i18n/server";
import { PageHeader } from "@/components/ui";
import { requireSuperAdmin } from "@/lib/auth/session";
import { getDb } from "@/lib/db/store";
import { CategoryRow } from "../SystemForms";

export async function generateMetadata() {
  return { title: (await getTr())("Certificate categories") };
}

export default async function CategoriesPage() {
  const tr = await getTr();
  await requireSuperAdmin();
  const db = await getDb();
  return (
    <div>
      <PageHeader title={tr("Certificate categories")} description={tr("Certificate types available to all organizations (Course Completion, Internship, Award…).")} />
      <div className="card overflow-hidden">
        <div className="card-header"><h2 className="card-title">{tr("Categories ({0})", db.categories.length)}</h2></div>
        {db.categories.map((c) => <CategoryRow key={c.id} cat={c} />)}
        <div className="bg-slate-50"><CategoryRow /></div>
      </div>
    </div>
  );
}
