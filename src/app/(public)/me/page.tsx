import { getTr } from "@/lib/i18n/server";
import Link from "next/link";
import { ArrowRight, Award, Download, ExternalLink, LogOut, Mail, UserRound } from "lucide-react";
import { CertificateSvg } from "@/components/certificate/CertificateSvg";
import { OpenBadgeDownloads } from "@/components/certificate/OpenBadgeDownloads";
import { Alert, Badge, EmptyState, StatusBadge } from "@/components/ui";
import { requireRecipientSession } from "@/lib/auth/session";
import { pageSize } from "@/lib/certificate/layout";
import { toRenderData } from "@/lib/certificate/render-data";
import { canShareToLinkedIn, linkedInAddToProfileUrl } from "@/lib/certificate/share";
import { getDb } from "@/lib/db/store";
import { certificatesForEmails, publicProfileCertificates } from "@/lib/recipient-portal/core";
import { hasFeature } from "@/lib/services/plans";
import { hiddenCertificateIds, listRecipientEmails } from "@/lib/services/recipient-accounts";
import { appUrl, formatDate } from "@/lib/utils";
import { recipientSignOutAction } from "./actions";
import { AddEmailForm, CertificateActions, DeleteAccountForm, EmailRowActions, ProfileForm } from "./PortalForms";

export async function generateMetadata() {
  return { title: (await getTr())("My certificates"), robots: { index: false } };
}

/** Recipient portal (AV-73): every certificate issued to the account's verified emails, across all organizations. */
export default async function RecipientPortal({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const tr = await getTr();
  const { account } = await requireRecipientSession();
  const { claimed } = await searchParams;
  const db = await getDb();
  const emails = await listRecipientEmails(account.id);
  const items = certificatesForEmails(db, emails.map((e) => e.email), await hiddenCertificateIds(account.id));
  const shownOnProfile = publicProfileCertificates(items).length;
  const organizations = new Set(items.map((i) => i.organization.id)).size;
  const base = appUrl();
  const profileUrl = account.handle ? `${base}/u/${account.handle}` : null;

  return (
    <section className="bg-slate-50 py-10">
      <div className="mx-auto max-w-6xl space-y-8 px-4 sm:px-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-sm text-slate-500">{account.displayName || account.primaryEmail}</p>
            <h1 className="text-2xl font-semibold">{tr("My certificates")}</h1>
            <p className="mt-1 text-sm text-slate-500">{tr("{0} certificates from {1} organizations", items.length, organizations)}</p>
          </div>
          <div className="flex flex-wrap gap-2">
            {profileUrl && account.profilePublic && (
              <Link href={`/u/${account.handle}`} className="btn-secondary"><ExternalLink className="h-4 w-4" />{" "}{tr("View public profile")}</Link>
            )}
            <form action={recipientSignOutAction}>
              <button type="submit" className="btn-ghost"><LogOut className="h-4 w-4" />{" "}{tr("Sign out")}</button>
            </form>
          </div>
        </div>

        {claimed === "added" && <Alert tone="green">{tr("Email added. Certificates issued to it now appear below.")}</Alert>}
        {claimed === "merged" && <Alert tone="green">{tr("Email added and the account that used it was merged into this one.")}</Alert>}

        {items.length === 0 ? (
          <EmptyState icon={Award} title={tr("No certificates yet")} description={tr("Certificates issued to your email addresses appear here. Add another address below if an organization used a different one.")} />
        ) : (
          <ul className="space-y-4">
            {items.map(({ certificate: c, organization: org, status, hidden, replacement }) => {
              const size = pageSize(c.design);
              const publicEligible = status === "valid" || status === "expired";
              const artworkId = `art-${c.certificateNumber}`;
              return (
                <li key={c.id} className="card grid gap-5 p-5 md:grid-cols-[220px_minmax(0,1fr)]">
                  <Link href={`/c/${c.certificateNumber}`} id={artworkId} className="block overflow-hidden rounded-md bg-white ring-1 ring-slate-900/10" aria-label={tr("Preview")}>
                    <CertificateSvg design={c.design} data={toRenderData(c, org)} />
                  </Link>
                  <div className="min-w-0 space-y-3">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-sm text-slate-500">{tr("{0} · issued {1}", org.name, formatDate(c.issuedAt, true))}</p>
                        <h2 className="truncate text-lg font-semibold">
                          <Link href={`/c/${c.certificateNumber}`} className="hover:text-brand-700">{c.title}</Link>
                        </h2>
                        <p className="mono text-xs text-slate-500">{c.certificateNumber}{c.expiresAt ? ` · ${tr("expires {0}", formatDate(c.expiresAt))}` : ""}</p>
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        <StatusBadge status={status} />
                        {publicEligible && account.profilePublic && <Badge tone={hidden ? "slate" : "blue"}>{hidden ? tr("Hidden from profile") : tr("On profile")}</Badge>}
                      </div>
                    </div>
                    {status === "revoked" && (
                      <p className="text-sm text-red-700">
                        {c.revocationPublic && c.revocationReason ? tr("Revoked by the issuer: {0}", c.revocationReason) : tr("Revoked by the issuer.")}
                      </p>
                    )}
                    {status === "replaced" && (
                      <p className="text-sm text-violet-700">
                        {replacement
                          ? tr("Replaced by {0}.", <Link href={`/c/${replacement.certificateNumber}`} className="font-medium underline">{replacement.title} ({replacement.certificateNumber})</Link>)
                          : tr("This certificate was replaced by the issuer.")}
                      </p>
                    )}
                    {status === "suspended" && <p className="text-sm text-amber-700">{tr("Suspended by the issuer.")}</p>}
                    <CertificateActions
                      certificateId={c.id} certificateNumber={c.certificateNumber} viewUrl={`${base}/c/${c.certificateNumber}`} hidden={hidden} publicEligible={publicEligible}
                      linkedInUrl={canShareToLinkedIn(status) ? linkedInAddToProfileUrl({ title: c.title, organization: org.name, issuedAt: c.issuedAt, expiresAt: c.expiresAt, verificationUrl: c.verificationUrl, certificateNumber: c.certificateNumber }) : null}
                    />
                    {Boolean(c.certificateHash) && hasFeature(db, org, "open_badges") && (
                      <OpenBadgeDownloads certificateNumber={c.certificateNumber} badge={size.w === size.h} artworkId={artworkId} />
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}

        <div className="grid gap-6 lg:grid-cols-2">
          <div className="card card-body">
            <h2 className="card-title flex items-center gap-2"><UserRound className="h-4 w-4" />{" "}{tr("Public profile")}</h2>
            <p className="mt-1 mb-4 text-sm text-slate-500">
              {account.profilePublic && profileUrl
                ? tr("Your profile at {0} shows {1} certificates.", <Link href={`/u/${account.handle}`} className="font-medium text-brand-600">{profileUrl}</Link>, shownOnProfile)
                : tr("Your profile is private. Choose an address and make it public to share all your certificates with one link.")}
            </p>
            <ProfileForm displayName={account.displayName} handle={account.handle} profilePublic={account.profilePublic} profileBase={`${base.replace(/^https?:\/\//, "")}/u/`} />
          </div>

          <div className="space-y-6">
            <div className="card card-body">
              <h2 className="card-title flex items-center gap-2"><Mail className="h-4 w-4" />{" "}{tr("Email addresses")}</h2>
              <p className="mt-1 mb-4 text-sm text-slate-500">{tr("Certificates issued to any of these addresses appear in your account. Add every address organizations may have used.")}</p>
              <ul className="mb-4 divide-y divide-slate-100 rounded-lg border border-slate-200">
                {emails.map((e) => (
                  <li key={e.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm">
                    <span className="flex items-center gap-2">
                      {e.email}
                      {e.email === account.primaryEmail && <Badge tone="blue">{tr("Primary")}</Badge>}
                    </span>
                    <EmailRowActions emailId={e.id} email={e.email} primary={e.email === account.primaryEmail} />
                  </li>
                ))}
              </ul>
              <AddEmailForm />
            </div>

            <div className="card card-body">
              <h2 className="card-title">{tr("Your data")}</h2>
              <p className="mt-1 mb-4 text-sm text-slate-500">{tr("Download a copy of your account data, or delete your account. Deleting it does not revoke your certificates: they belong to the organizations that issued them and stay verifiable.")}</p>
              <a href="/me/export" className="btn-secondary mb-5"><Download className="h-4 w-4" />{" "}{tr("Download my data (JSON)")}</a>
              <details className="rounded-lg border border-red-200 bg-red-50/50 p-3">
                <summary className="cursor-pointer text-sm font-medium text-red-700">{tr("Delete my account")}</summary>
                <div className="mt-3"><DeleteAccountForm /></div>
              </details>
            </div>
          </div>
        </div>

        <p className="text-center text-xs text-slate-500">
          <Link href="/verify" className="inline-flex items-center gap-1 hover:text-slate-800">{tr("Verify a certificate")}<ArrowRight className="h-3 w-3" /></Link>
        </p>
      </div>
    </section>
  );
}
