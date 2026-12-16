import { getTr } from "@/lib/i18n/server";
import Link from "next/link";
import { ExternalLink, FileText, Plus, ShieldCheck, Users } from "lucide-react";
import { Alert, Badge, EmptyState, PageHeader, StatCard, Tabs } from "@/components/ui";
import { ActionButton } from "@/components/ActionButton";
import { requireSuperAdmin } from "@/lib/auth/session";
import { getDb } from "@/lib/db/store";
import { acceptanceCounts, LEGAL_KINDS, listLegalDocuments, usersUpToDate, type LegalKind } from "@/lib/services/legal";
import { formatDate, formatNumber } from "@/lib/utils";
import { deleteLegalDraftAction, publishLegalAction } from "./actions";

export async function generateMetadata() {
  return { title: (await getTr())("Legal documents") };
}

export default async function LegalDocumentsPage({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const tr = await getTr();
  await requireSuperAdmin();
  const sp = await searchParams;
  const kind: LegalKind = sp.kind === "privacy" ? "privacy" : "terms";
  const meta = LEGAL_KINDS.find((k) => k.kind === kind)!;
  const docs = await listLegalDocuments(kind);
  const counts = await acceptanceCounts(docs.map((d) => d.id));
  const current = docs.find((d) => d.status === "published") ?? null;
  const db = await getDb();
  // people who must accept the terms: active organization users (platform administrators are not asked)
  const active = db.users.filter((u) => u.role !== "super_admin" && u.status === "active");
  const orgUsers = active.length;
  const required = kind === "terms" ? docs.find((d) => d.status !== "draft" && d.requiresAcceptance) ?? null : null;
  // a user is up to date after accepting the required version or any later one
  const accepted = required ? await usersUpToDate() : null;
  const upToDate = accepted ? active.filter((u) => accepted.has(u.id)).length : 0;

  return (
    <div className="space-y-5">
      <PageHeader
        title={tr("Legal documents")}
        description={tr("Write and publish the Terms & Conditions and Privacy Policy. Publishing a new terms version that asks for acceptance shows every organization user an acceptance window until they accept it.")}
        actions={
          <>
            <Link href={meta.path} target="_blank" className="btn-secondary"><ExternalLink className="h-4 w-4" />{tr("View public page")}</Link>
            <Link href={`/admin/legal/new?kind=${kind}`} className="btn-primary"><Plus className="h-4 w-4" />{tr("New version")}</Link>
          </>
        }
      />
      <Tabs active={kind} tabs={LEGAL_KINDS.map((k) => ({ key: k.kind, label: k.label, href: `/admin/legal?kind=${k.kind}` }))} />

      {!current && (
        <Alert tone="amber" title={tr("Nothing published yet")}>
          {kind === "terms"
            ? tr("Registration links to an empty page and nobody is asked to accept terms until you publish a version. Complete the starter draft below and publish it.")
            : tr("The public privacy page is empty until you publish a version.")}
        </Alert>
      )}

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard label={tr("Current version")} value={current ? current.version : "—"} icon={FileText} hint={current ? tr("Published {0}", formatDate(current.publishedAt)) : tr("Not published")} />
        <StatCard label={tr("Versions")} value={docs.length} icon={FileText} tone="slate" hint={tr("{0} drafts", docs.filter((d) => d.status === "draft").length)} />
        {kind === "terms" && (
          <>
            <StatCard label={tr("Accepted required version")} value={required ? formatNumber(upToDate) : "—"} icon={ShieldCheck} tone="green" hint={required ? tr("Version {0} or later", required.version) : tr("No version asks for acceptance")} />
            <StatCard label={tr("Still to accept")} value={required ? formatNumber(orgUsers - upToDate) : "—"} icon={Users} tone="amber" hint={tr("Of {0} active organization users", formatNumber(orgUsers))} />
          </>
        )}
      </div>

      <div className="card overflow-hidden">
        {docs.length === 0 ? (
          <EmptyState icon={FileText} title={tr("No versions yet")} description={tr("Create the first version of this document.")} action={<Link href={`/admin/legal/new?kind=${kind}`} className="btn-primary">{tr("New version")}</Link>} />
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>{tr("Version")}</th>
                  <th>{tr("Title")}</th>
                  <th>{tr("Status")}</th>
                  {kind === "terms" && <th>{tr("Acceptance")}</th>}
                  <th>{tr("Published")}</th>
                  <th className="text-right">{tr("Actions")}</th>
                </tr>
              </thead>
              <tbody>
                {docs.map((d) => (
                  <tr key={d.id}>
                    <td className="font-medium text-slate-900"><Link href={`/admin/legal/${d.id}`} className="hover:text-brand-700">{d.version}</Link></td>
                    <td className="wrap">{d.title}</td>
                    <td>
                      <Badge tone={d.status === "published" ? "green" : d.status === "draft" ? "amber" : "slate"} dot>{d.status === "published" ? "Live" : d.status === "draft" ? "Draft" : "Archived"}</Badge>
                    </td>
                    {kind === "terms" && (
                      <td className="text-[13px] text-slate-600">
                        {d.requiresAcceptance ? tr("Required") : tr("Not asked again")}
                        {d.status !== "draft" && <span className="text-slate-400"> · {tr("{0} accepted", formatNumber(counts.get(d.id) ?? 0))}</span>}
                      </td>
                    )}
                    <td className="text-[13px] text-slate-600">{d.publishedAt ? formatDate(d.publishedAt) : "—"}</td>
                    <td>
                      <div className="flex justify-end gap-1.5">
                        <Link href={`/admin/legal/${d.id}`} className="btn-secondary btn-sm">{d.status === "draft" ? tr("Edit") : tr("View")}</Link>
                        {d.status === "draft" && (
                          <>
                            <ActionButton action={publishLegalAction.bind(null, d.id)} className="btn-primary btn-sm" confirmText={kind === "terms" && d.requiresAcceptance ? `Publish version ${d.version}? Every organization user will be asked to accept it.` : `Publish version ${d.version}?`}>{tr("Publish")}</ActionButton>
                            <ActionButton action={deleteLegalDraftAction.bind(null, d.id)} className="btn-ghost btn-sm text-red-600" confirmText={`Delete draft ${d.version}?`}>{tr("Delete")}</ActionButton>
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
