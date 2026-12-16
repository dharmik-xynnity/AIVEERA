import { getTr } from "@/lib/i18n/server";
import { PageHeader } from "@/components/ui";
import { requireSuperAdmin } from "@/lib/auth/session";
import { getLegalDocument, LEGAL_KINDS, listLegalDocuments, type LegalKind } from "@/lib/services/legal";
import { LegalEditor } from "../LegalForms";

export async function generateMetadata() {
  return { title: (await getTr())("New legal document version") };
}

/** Suggests the next version number after every existing one (drafts included): none → 1.0, 1.0 and 2.3 → 3.0. */
function nextVersion(existing: string[]) {
  const majors = existing.map((v) => Number(/^(\d+)/.exec(v)?.[1] ?? NaN)).filter((n) => Number.isFinite(n));
  return majors.length ? `${Math.max(...majors) + 1}.0` : "1.0";
}

export default async function NewLegalVersionPage({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const tr = await getTr();
  await requireSuperAdmin();
  const sp = await searchParams;
  const kind: LegalKind = sp.kind === "privacy" ? "privacy" : "terms";
  const meta = LEGAL_KINDS.find((k) => k.kind === kind)!;
  const docs = await listLegalDocuments(kind);
  // start from the version asked for (?from=), else the live one, else the newest
  const from = (sp.from ? await getLegalDocument(sp.from) : null) ?? docs.find((d) => d.status === "published") ?? docs[0];

  return (
    <div className="space-y-5">
      <PageHeader
        title={tr("New version · {0}", tr(meta.label))}
        description={tr("Start from the current text, change what you need and save a draft. Nothing changes for users until you publish.")}
        breadcrumb={[{ label: "Legal documents", href: `/admin/legal?kind=${kind}` }, { label: "New version" }]}
      />
      <LegalEditor
        id={null}
        initial={{
          kind,
          version: nextVersion(docs.map((d) => d.version)),
          title: from?.title ?? meta.label,
          content: from?.content ?? `# ${meta.label}\n\n`,
          changeSummary: "",
          requiresAcceptance: true,
        }}
      />
    </div>
  );
}
