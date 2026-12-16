import { getTr } from "@/lib/i18n/server";
import { LegalPage } from "@/components/marketing/LegalPage";
import { getDb } from "@/lib/db/store";
import { currentLegalDocument } from "@/lib/services/legal";

export async function generateMetadata() {
  const doc = await currentLegalDocument("terms");
  return { title: doc?.title ?? (await getTr())("Terms & Conditions") };
}

export default async function Page() {
  const [doc, db] = await Promise.all([currentLegalDocument("terms"), getDb()]);
  return <LegalPage doc={doc} fallbackTitle="Terms & Conditions" emptyText="Our Terms & Conditions will be published here shortly." supportEmail={db.settings.supportEmail} />;
}
