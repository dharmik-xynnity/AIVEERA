import { getTr } from "@/lib/i18n/server";
import Link from "next/link";
import { notFound } from "next/navigation";
import { BadgeCheck } from "lucide-react";
import { CertificateSvg } from "@/components/certificate/CertificateSvg";
import { EmptyState, StatusBadge } from "@/components/ui";
import { toRenderData } from "@/lib/certificate/render-data";
import { getDb } from "@/lib/db/store";
import { HANDLE_RULE, certificatesForEmails, publicProfileCertificates } from "@/lib/recipient-portal/core";
import { getClientInfo, rateLimit } from "@/lib/security";
import { findRecipientAccountByHandle, hiddenCertificateIds, listRecipientEmails } from "@/lib/services/recipient-accounts";
import { formatDate } from "@/lib/utils";

async function load(handle: string) {
  const h = handle.toLowerCase();
  if (!HANDLE_RULE.test(h)) return null;
  const account = await findRecipientAccountByHandle(h);
  if (!account || !account.profilePublic) return null;
  const emails = await listRecipientEmails(account.id);
  const items = publicProfileCertificates(certificatesForEmails(await getDb(), emails.map((e) => e.email), await hiddenCertificateIds(account.id)));
  return { account, items };
}

export async function generateMetadata({ params }: { params: Promise<{ handle: string }> }) {
  const tr = await getTr();
  const data = await load((await params).handle);
  const name = data ? data.account.displayName || data.account.handle : null;
  return { title: name ? tr("{0} — certificates", name) : tr("Profile not found"), robots: { index: false } };
}

/** Public recipient profile (AV-73): the certificates the recipient chose to show, while they are valid or expired. */
export default async function PublicRecipientProfile({ params }: { params: Promise<{ handle: string }> }) {
  const client = await getClientInfo();
  if (!(await rateLimit(`recipient-profile:${client.ip}`, 60)).allowed) notFound();
  const data = await load((await params).handle);
  if (!data) notFound();
  const tr = await getTr();
  const { account, items } = data;
  const name = account.displayName || account.handle!;
  return (
    <section className="bg-slate-50 py-10">
      <div className="mx-auto max-w-5xl px-4 sm:px-6">
        <div className="mb-8">
          <p className="text-sm text-slate-500">{tr("Certificates of")}</p>
          <h1 className="text-3xl font-semibold tracking-tight">{name}</h1>
          <p className="mt-1 text-sm text-slate-500">{tr("Each certificate links to its verification page, which always shows its current status.")}</p>
        </div>
        {items.length === 0 ? (
          <EmptyState icon={BadgeCheck} title={tr("No certificates to show")} />
        ) : (
          <ul className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {items.map(({ certificate: c, organization: org, status }) => (
              <li key={c.id} className="card overflow-hidden">
                <Link href={`/verify/${c.certificateNumber}?s=link`} className="block">
                  <div className="border-b border-slate-100 bg-white"><CertificateSvg design={c.design} data={toRenderData(c, org)} /></div>
                  <div className="space-y-1 p-4">
                    <div className="flex items-start justify-between gap-2">
                      <h2 className="font-semibold">{c.title}</h2>
                      <StatusBadge status={status} />
                    </div>
                    <p className="text-sm text-slate-500">{tr("{0} · issued {1}", org.name, formatDate(c.issuedAt, true))}</p>
                    <p className="inline-flex items-center gap-1 text-xs font-medium text-brand-600"><BadgeCheck className="h-3.5 w-3.5" />{" "}{tr("Verify")}</p>
                  </div>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
