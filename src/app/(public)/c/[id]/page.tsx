import { getTr } from "@/lib/i18n/server";
import Link from "next/link";
import { notFound } from "next/navigation";
import QRCode from "qrcode";
import { BadgeCheck, Download, Printer } from "lucide-react";
import { CertificateSvg } from "@/components/certificate/CertificateSvg";
import { SharePanel } from "@/components/certificate/SharePanel";
import { StatusBadge } from "@/components/ui";
import { getDb } from "@/lib/db/store";
import { effectiveStatus, isIssued } from "@/lib/certificate/status";
import { toRenderData } from "@/lib/certificate/render-data";
import { appUrl, formatDate } from "@/lib/utils";
import { PrintButton } from "./PrintButton";
import { OpenBadgeDownloads } from "@/components/certificate/OpenBadgeDownloads";
import { pageSize } from "@/lib/certificate/layout";
import { hasFeature } from "@/lib/services/plans";
import { certificatePageMetadata } from "@/lib/certificate/share-preview";

/** Title, description and preview image when the certificate link is shared. */
export async function generateMetadata({ params }: { params: Promise<{ id: string }> }) {
  return certificatePageMetadata((await params).id, "Certificate");
}

/** Recipient-facing certificate view (no account required): view, download, print and share. */
export default async function CertificateView({ params }: { params: Promise<{ id: string }> }) {
  const tr = await getTr();
  const { id } = await params;
  const db = await getDb();
  const c = db.certificates.find((x) => x.certificateNumber === id.toUpperCase());
  if (!c || !isIssued(c)) notFound();
  const org = db.organizations.find((o) => o.id === c.organizationId)!;
  const st = effectiveStatus(c);
  const qr = await QRCode.toDataURL(`${c.verificationUrl}?s=qr`, { margin: 1, width: 320 });
  const openBadges = Boolean(c.certificateHash) && hasFeature(db, org, "open_badges");
  const size = pageSize(c.design);
  return (
    <section className="bg-slate-100 py-10">
      <div className="mx-auto max-w-6xl px-4 sm:px-6">
        <div className="no-print mb-6 flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-sm text-slate-500">{tr("{0} · issued {1}", org.name, formatDate(c.issuedAt, true))}</p>
            <h1 className="text-2xl font-semibold">{c.title}</h1>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <StatusBadge status={st} />
            <Link href={`/verify/${c.certificateNumber}?s=link`} className="btn-secondary"><BadgeCheck className="h-4 w-4" />{" "}{tr("Verify")}</Link>
            <PrintButton><Printer className="h-4 w-4" />{" "}{tr("Print")}</PrintButton>
            <a href={`/api/certificates/${c.certificateNumber}/pdf?download=1`} className="btn-primary"><Download className="h-4 w-4" />{" "}{tr("Download PDF")}</a>
          </div>
        </div>
        <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
          <div id="certificate-artwork" className="overflow-hidden rounded-lg bg-white shadow-2xl ring-1 ring-slate-900/5">
            <CertificateSvg design={c.design} data={toRenderData(c, org)} />
          </div>
          <div className="no-print card card-body h-fit">
            <h2 className="card-title mb-4">{tr("Share this certificate")}</h2>
            <SharePanel url={c.verificationUrl} viewUrl={`${appUrl()}/c/${c.certificateNumber}`} title={c.title} organization={org.name} certificateNumber={c.certificateNumber} issuedAt={c.issuedAt} expiresAt={c.expiresAt} status={st} qrDataUrl={qr} />
            <p className="mt-4 text-xs text-slate-500">{tr("The shared verification page always shows the certificate's current status.")}</p>
            <Link href="/me" className="mt-4 inline-flex items-center gap-1 text-sm font-medium text-brand-600 hover:text-brand-700">{tr("Is this yours? See all your certificates")}</Link>
            {openBadges && (
              <div className="mt-6 border-t border-slate-100 pt-4">
                <h3 className="text-sm font-semibold">{tr("Open Badge")}</h3>
                <p className="mt-1 mb-3 text-xs text-slate-500">{tr("Add this credential to a digital wallet or share it with a university or employer. It can be verified without contacting AIVEERA.")}</p>
                <OpenBadgeDownloads certificateNumber={c.certificateNumber} badge={size.w === size.h} />
              </div>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
