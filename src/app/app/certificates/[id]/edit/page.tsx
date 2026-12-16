import { getTr } from "@/lib/i18n/server";
import { notFound, redirect } from "next/navigation";
import { PageHeader } from "@/components/ui";
import { requireOrgSession } from "@/lib/auth/session";
import { getDb } from "@/lib/db/store";
import { CertificateForm } from "../../CertificateForm";
import { certificateFormProps } from "../../form-props";

export async function generateMetadata() {
  return { title: (await getTr())("Edit draft") };
}

export default async function EditDraft({ params }: { params: Promise<{ id: string }> }) {
  const tr = await getTr();
  const { id } = await params;
  const { user, org } = await requireOrgSession("certificates.edit_draft");
  const db = await getDb();
  const c = db.certificates.find((x) => x.id === id && x.organizationId === org.id);
  if (!c) notFound();
  if (c.status !== "draft") redirect(`/app/certificates/${id}`);
  return (
    <div>
      <PageHeader
        breadcrumb={[{ label: tr("Certificates"), href: "/app/certificates" }, { label: c.certificateNumber, href: `/app/certificates/${id}` }, { label: tr("Edit") }]}
        title={tr("Edit draft")}
        description={tr("Drafts can be edited freely until they are issued.")}
      />
      <CertificateForm
        {...certificateFormProps(db, org, user)}
        certId={c.id}
        certificateNumber={c.certificateNumber}
        defaults={{ ...c }}
      />
    </div>
  );
}
