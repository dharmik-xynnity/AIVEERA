import { getTr } from "@/lib/i18n/server";
import Link from "next/link";
import { Alert, PageHeader } from "@/components/ui";
import { requireOrgSession } from "@/lib/auth/session";
import { getDb } from "@/lib/db/store";
import { sha256 } from "@/lib/crypto";
import { hasFeature } from "@/lib/services/plans";
import { BrandingForm } from "../SettingsForms";
import { SettingsTabs } from "../SettingsTabs";
import { SigningKeyCard } from "./SigningKeyCard";
import { PdfSigningCard } from "./PdfSigningCard";
import { organizationPdfCertificate, platformSignerName, usesOwnCertificate } from "@/lib/pdf-signing/service";
import { issuerDid, organizationKeys } from "@/lib/credentials/keys";
import { appUrl } from "@/lib/utils";

export async function generateMetadata() {
  return { title: (await getTr())("Branding") };
}

export default async function BrandingPage() {
  const tr = await getTr();
  const { org } = await requireOrgSession("org.manage");
  const db = await getDb();
  const canBrand = hasFeature(db, org, "custom_branding");
  const pdfCert = organizationPdfCertificate(db, org.id);
  return (
    <div>
      <PageHeader title={tr("Settings")} description={tr("Customize how your certificates, emails and verification pages look.")} />
      <SettingsTabs active="branding" />
      {!canBrand && <Alert tone="amber" className="mb-6" title={tr("Custom branding is a Professional feature")}>{tr("{0} to customize colors, email branding and verification pages.", <Link href="/app/settings/billing" className="underline">{tr("Upgrade your plan")}</Link>)}</Alert>}
      <BrandingForm org={org} domainToken={sha256(org.id).slice(0, 24)} canBrand={canBrand} canDomain={hasFeature(db, org, "custom_domain")} />
      <PdfSigningCard
        enabled={hasFeature(db, org, "pdf_signing")}
        own={pdfCert && {
          subject: pdfCert.subject, issuer: pdfCert.issuer, serialNumber: pdfCert.serialNumber, fingerprint: pdfCert.fingerprint,
          notBefore: pdfCert.notBefore, notAfter: pdfCert.notAfter, createdAt: pdfCert.createdAt,
        }}
        usingOwn={usesOwnCertificate(db, org)}
        platformSigner={platformSignerName(db)}
      />
      <SigningKeyCard
        enabled={hasFeature(db, org, "open_badges")}
        did={issuerDid(org)}
        didUrl={`${appUrl()}/issuers/${org.id}/did.json`}
        keys={organizationKeys(db, org.id).map((k) => ({ id: k.id, status: k.status, createdAt: k.createdAt, retiredAt: k.retiredAt }))}
      />
    </div>
  );
}
