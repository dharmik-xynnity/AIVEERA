import { getTr } from "@/lib/i18n/server";
import Link from "next/link";
import { Layers } from "lucide-react";
import { Alert, EmptyState, PageHeader } from "@/components/ui";
import { requireOrgSession } from "@/lib/auth/session";
import { getDb } from "@/lib/db/store";
import { CertificateForm, type CertFormDefaults } from "../CertificateForm";
import { certificateFormProps } from "../form-props";

export async function generateMetadata() {
  return { title: (await getTr())("Issue certificate") };
}

export default async function NewCertificate({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const tr = await getTr();
  const sp = await searchParams;
  const { user, org } = await requireOrgSession(sp.replace ? "certificates.revoke" : "certificates.create");
  const db = await getDb();
  const props = certificateFormProps(db, org, user);
  const original = sp.replace ? db.certificates.find((c) => c.id === sp.replace && c.organizationId === org.id) : null;

  let defaults: CertFormDefaults = { issuerName: user.name, templateId: sp.template };
  if (original) {
    defaults = {
      templateId: original.templateId, type: original.type, recipientName: original.recipientName, recipientEmail: original.recipientEmail,
      recipientExternalId: original.recipientExternalId, title: original.title, description: original.description, courseName: original.courseName,
      courseDuration: original.courseDuration, grade: original.grade, credentialLevel: original.credentialLevel, issuerName: original.issuerName,
      issuerDesignation: original.issuerDesignation, issuedAt: new Date().toISOString().slice(0, 10), expiresAt: original.expiresAt, metadata: original.metadata,
    };
  }

  return (
    <div>
      <PageHeader
        breadcrumb={[{ label: tr("Certificates"), href: "/app/certificates" }, { label: original ? tr("Replace") : tr("New") }]}
        title={original ? tr("Replace {0}", original.certificateNumber) : tr("Issue a certificate")}
        description={original ? tr("Issued certificates are immutable. Correct the details below to issue a replacement — the original will be marked as replaced and linked to the new certificate.") : tr("Fill in the certificate details. Issue it to one person, or to several people and groups at once.")}
      />
      {original && (
        <Alert tone="blue" className="mb-6" title={tr("Replacement workflow")}>
          {tr("The original certificate stays in the verification system and will display “This certificate has been replaced”, pointing verifiers to the new certificate.")}
        </Alert>
      )}
      {props.templates.length === 0 ? (
        <div className="card">
          <EmptyState icon={Layers} title={tr("Choose a template first")} description={tr("Certificates are generated from reusable templates. Start from one of the ready-made designs in the template library, or design your own.")} action={<div className="flex flex-wrap justify-center gap-2"><Link href="/app/templates/library" className="btn-primary">{tr("Browse template library")}</Link><Link href="/app/templates/new" className="btn-secondary">{tr("Design from scratch")}</Link></div>} />
        </div>
      ) : (
        <CertificateForm
          {...props}
          defaults={defaults}
          replaceOf={original?.id}
          initialGroupIds={original ? [] : (sp.groups ?? "").split(",").filter(Boolean)}
          initialRecipientIds={original ? [] : (sp.recipients ?? "").split(",").filter(Boolean)}
        />
      )}
    </div>
  );
}
