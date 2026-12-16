import { getTr } from "@/lib/i18n/server";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Copy, ExternalLink } from "lucide-react";
import { Alert, Badge, DescriptionList, PageHeader } from "@/components/ui";
import { ActionButton } from "@/components/ActionButton";
import { LegalContent } from "@/components/LegalContent";
import { requireSuperAdmin } from "@/lib/auth/session";
import { getDb } from "@/lib/db/store";
import { acceptanceCounts, getLegalDocument, LEGAL_KINDS, listAcceptances } from "@/lib/services/legal";
import { formatDateTime, formatNumber } from "@/lib/utils";
import { publishLegalAction } from "../actions";
import { LegalEditor } from "../LegalForms";

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }) {
  const doc = await getLegalDocument((await params).id);
  return { title: doc ? `${doc.title} ${doc.version}` : (await getTr())("Legal document") };
}

export default async function LegalDocumentPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string>> }) {
  const tr = await getTr();
  await requireSuperAdmin();
  const { id } = await params;
  const sp = await searchParams;
  const doc = await getLegalDocument(id);
  if (!doc) notFound();
  const meta = LEGAL_KINDS.find((k) => k.kind === doc.kind)!;
  const breadcrumb = [{ label: "Legal documents", href: `/admin/legal?kind=${doc.kind}` }, { label: `${meta.label} ${doc.version}` }];
  const saved = sp.saved === "published" ? <Alert tone="green" title={tr("Published")}>{tr("Version {0} is now live.", doc.version)}</Alert> : sp.saved === "draft" ? <Alert tone="green">{tr("Draft saved.")}</Alert> : null;

  if (doc.status === "draft") {
    return (
      <div className="space-y-5">
        <PageHeader
          title={tr("Edit draft · {0} {1}", tr(meta.label), doc.version)}
          description={tr("Drafts are only visible here. Publish to replace the live version.")}
          breadcrumb={breadcrumb}
          actions={<ActionButton action={publishLegalAction.bind(null, doc.id)} className="btn-secondary" confirmText={`Publish version ${doc.version} as saved?`}>{tr("Publish saved draft")}</ActionButton>}
        />
        {saved}
        <LegalEditor
          id={doc.id}
          initial={{ kind: doc.kind, version: doc.version, title: doc.title, content: doc.content, changeSummary: doc.changeSummary, requiresAcceptance: doc.requiresAcceptance }}
        />
      </div>
    );
  }

  const db = await getDb();
  const users = new Map(db.users.map((u) => [u.id, u]));
  const [count, acceptances] = doc.kind === "terms" ? [(await acceptanceCounts([doc.id])).get(doc.id) ?? 0, await listAcceptances(doc.id, 50)] : [0, []];
  const sourceLabel = { registration: "At registration", invite: "Accepting an invitation", prompt: "Acceptance window" } as const;

  return (
    <div className="space-y-5">
      <PageHeader
        title={`${doc.title} ${doc.version}`}
        breadcrumb={breadcrumb}
        meta={<Badge tone={doc.status === "published" ? "green" : "slate"} dot>{doc.status === "published" ? "Live" : "Archived"}</Badge>}
        actions={
          <>
            {doc.status === "published" && <Link href={meta.path} target="_blank" className="btn-secondary"><ExternalLink className="h-4 w-4" />{tr("Public page")}</Link>}
            <Link href={`/admin/legal/new?kind=${doc.kind}&from=${doc.id}`} className="btn-primary"><Copy className="h-4 w-4" />{tr("New version from this")}</Link>
          </>
        }
      />
      {saved}
      <div className="card p-5">
        <DescriptionList
          cols={3}
          items={[
            { label: tr("Published"), value: formatDateTime(doc.publishedAt) },
            { label: tr("Published by"), value: (doc.publishedBy && users.get(doc.publishedBy)?.name) || "—" },
            ...(doc.kind === "terms"
              ? [
                  { label: tr("Acceptance"), value: doc.requiresAcceptance ? tr("Required from every user") : tr("Correction — not asked again") },
                  { label: tr("Accepted by"), value: tr("{0} users", formatNumber(count)) },
                ]
              : []),
            ...(doc.changeSummary ? [{ label: tr("What changed"), value: doc.changeSummary }] : []),
          ]}
        />
      </div>
      <div className="grid gap-5 lg:grid-cols-[1fr_360px]">
        <div className="card p-6"><LegalContent content={doc.content} /></div>
        {doc.kind === "terms" && (
          <div className="card h-fit overflow-hidden">
            <div className="card-header"><p className="card-title">{tr("Recent acceptances")}</p></div>
            {acceptances.length === 0 ? (
              <p className="px-4 py-6 text-center text-sm text-slate-500">{tr("Nobody has accepted this version yet.")}</p>
            ) : (
              <ul className="divide-y divide-slate-100">
                {acceptances.map((a) => {
                  const u = users.get(a.userId);
                  return (
                    <li key={a.userId} className="px-4 py-2.5 text-[13px]">
                      <p className="font-medium text-slate-900">{u?.name ?? a.userId}</p>
                      <p className="text-slate-500">{u?.email} · {tr(sourceLabel[a.source])}</p>
                      <p className="text-xs text-slate-400">{formatDateTime(a.acceptedAt)}{a.ipAddress ? ` · ${a.ipAddress}` : ""}</p>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
