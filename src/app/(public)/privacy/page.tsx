import { getTr } from "@/lib/i18n/server";
import { LegalPage } from "@/components/marketing/LegalPage";
import { getDb } from "@/lib/db/store";
import { currentLegalDocument } from "@/lib/services/legal";

export async function generateMetadata() {
  const doc = await currentLegalDocument("privacy");
  return { title: doc?.title ?? (await getTr())("Privacy Policy") };
}

export default async function Page() {
  const [doc, db] = await Promise.all([currentLegalDocument("privacy"), getDb()]);
  return <LegalPage doc={doc} fallbackTitle="Privacy Policy" emptyText="Our Privacy Policy will be published here shortly." supportEmail={db.settings.supportEmail} />;
}
