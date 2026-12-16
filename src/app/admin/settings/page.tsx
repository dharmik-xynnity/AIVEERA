import { getTr } from "@/lib/i18n/server";
import { PageHeader } from "@/components/ui";
import { requireSuperAdmin } from "@/lib/auth/session";
import { getDb } from "@/lib/db/store";
import { organizationPdfCertificate } from "@/lib/pdf-signing/service";
import { PlatformSettingsForm } from "../SystemForms";
import { PlatformPdfCertificateCard } from "./PlatformPdfCertificateCard";

export async function generateMetadata() {
  return { title: (await getTr())("Platform & security") };
}

export default async function AdminSettings() {
  const tr = await getTr();
  await requireSuperAdmin();
  const db = await getDb();
  const platformCert = organizationPdfCertificate(db, null);
  return (
    <div>
      <PageHeader title={tr("Platform & security settings")} description={tr("Global configuration, security policy and rate limits.")} />
      <PlatformSettingsForm settings={db.settings} />
      <PlatformPdfCertificateCard
        current={platformCert && {
          source: platformCert.source, subject: platformCert.subject, issuer: platformCert.issuer, fingerprint: platformCert.fingerprint,
          notBefore: platformCert.notBefore, notAfter: platformCert.notAfter,
        }}
      />
    </div>
  );
}
