import { getTr } from "@/lib/i18n/server";
import { PageHeader } from "@/components/ui";
import { requireSuperAdmin } from "@/lib/auth/session";
import { getDb } from "@/lib/db/store";
import { EmailTemplateForm } from "../SystemForms";
import { agentAvailable } from "@/lib/ai/agents";

export async function generateMetadata() {
  return { title: (await getTr())("Email templates") };
}

export default async function EmailTemplatesPage() {
  const tr = await getTr();
  await requireSuperAdmin();
  const db = await getDb();
  const ai = agentAvailable(db, "email-writer");
  return (
    <div>
      <PageHeader title={tr("Email templates")} description={tr("Transactional emails. Organization branding (logo, colors, footer) is applied automatically.")} />
      <div className="grid gap-6 xl:grid-cols-2">
        {db.emailTemplates.map((t) => <EmailTemplateForm key={t.key} tpl={t} ai={ai} />)}
      </div>
    </div>
  );
}
