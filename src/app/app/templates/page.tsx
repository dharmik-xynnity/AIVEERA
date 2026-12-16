import { getTr } from "@/lib/i18n/server";
import Link from "next/link";
import { Layers, LayoutTemplate, Plus } from "lucide-react";
import { Alert, Badge, EmptyState, PageHeader } from "@/components/ui";
import { CertificateSvg } from "@/components/certificate/CertificateSvg";
import { requireOrgSession } from "@/lib/auth/session";
import { getDb } from "@/lib/db/store";
import { formatDate } from "@/lib/utils";
import { TemplateCardActions } from "./TemplateCardActions";

export async function generateMetadata() {
  return { title: (await getTr())("Templates") };
}

export default async function TemplatesPage({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const tr = await getTr();
  const sp = await searchParams;
  const { org } = await requireOrgSession("templates.manage");
  const db = await getDb();
  const showArchived = sp.archived === "1";
  const templates = db.templates.filter((t) => t.organizationId === org.id && (showArchived ? t.status === "archived" : t.status === "active"));
  const usage = (id: string) => db.certificates.filter((c) => c.templateId === id).length;
  const cat = (slug: string) => db.categories.find((c) => c.slug === slug)?.name ?? slug;
  return (
    <div>
      <PageHeader
        title={tr("Certificate templates")}
        description={tr("Reusable, branded designs. Issued certificates keep a frozen snapshot of their template, so later edits never alter issued certificates.")}
        actions={
          <>
            <Link href={showArchived ? "/app/templates" : "/app/templates?archived=1"} className="btn-secondary">{showArchived ? tr("Active templates") : tr("Archived")}</Link>
            <Link href="/app/templates/library" className="btn-secondary"><LayoutTemplate className="h-4 w-4" />{" "}{tr("Template library")}</Link>
            <Link href="/app/templates/new" className="btn-primary"><Plus className="h-4 w-4" />{" "}{tr("New template")}</Link>
          </>
        }
      />
      {sp.saved && <Alert tone="green" className="mb-4">{tr("Template saved.")}</Alert>}
      {templates.length === 0 ? (
        <div className="card"><EmptyState icon={Layers} title={showArchived ? tr("No archived templates") : tr("No templates yet")} description={tr("Design your first certificate template to start issuing.")} action={<div className="flex gap-2"><Link href="/app/templates/library" className="btn-secondary">{tr("Browse template library")}</Link><Link href="/app/templates/new" className="btn-primary">{tr("Create template")}</Link></div>} /></div>
      ) : (
        <div className="grid gap-5 md:grid-cols-2 2xl:grid-cols-3">
          {templates.map((t) => (
            <div key={t.id} className="card overflow-hidden">
              <Link href={`/app/templates/${t.id}`} className="block bg-slate-100 p-4 transition hover:bg-slate-200/70">
                <div className="overflow-hidden rounded shadow ring-1 ring-slate-900/5">
                  <CertificateSvg design={t.design} data={{
                    certificateNumber: "CERT-2026-XXXXXXXX", recipientName: "Recipient Name", title: t.name, description: "", courseName: "Course name",
                    courseDuration: null, grade: null, credentialLevel: null, issuedAt: "2026-08-10", expiresAt: null, issuerName: "Issuer", issuerDesignation: "Title",
                    organizationName: org.name, organizationLogo: org.logo, verificationUrl: "https://aiveera.app/verify/CERT-2026-XXXXXXXX",
                  }} />
                </div>
              </Link>
              <div className="flex items-start justify-between gap-3 p-4">
                <div className="min-w-0">
                  <Link href={`/app/templates/${t.id}`} className="font-semibold text-slate-900 hover:text-brand-700">{t.name}</Link>
                  <p className="mt-0.5 text-xs text-slate-500">{tr("{0} · v{1} · updated {2}", cat(t.type), t.version, formatDate(t.updatedAt))}</p>
                  <div className="mt-2 flex gap-1.5">
                    <Badge tone={t.design.canvas ? "violet" : "blue"}>{t.design.canvas ? tr("Custom design") : t.design.layout}</Badge>
                    <Badge tone="slate">{tr("{0} issued", usage(t.id))}</Badge>
                  </div>
                </div>
                <TemplateCardActions id={t.id} archived={t.status === "archived"} />
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
