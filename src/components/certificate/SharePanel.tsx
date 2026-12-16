"use client";

import { useTr } from "#tr";
import { Info, Mail, QrCode } from "lucide-react";
import { CopyButton } from "@/components/ui/client";
import { canShareToLinkedIn, linkedInAddToProfileUrl } from "@/lib/certificate/share";
import type { EffectiveStatus } from "@/lib/types";

/** LinkedIn's "in" mark (lucide has no brand icons). */
export function LinkedInIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden className={className} fill="currentColor">
      <path d="M20.45 20.45h-3.56v-5.57c0-1.33-.02-3.04-1.85-3.04-1.85 0-2.14 1.45-2.14 2.94v5.67H9.35V9h3.41v1.56h.05c.48-.9 1.64-1.85 3.37-1.85 3.6 0 4.27 2.37 4.27 5.46v6.28ZM5.34 7.43a2.07 2.07 0 1 1 0-4.13 2.07 2.07 0 0 1 0 4.13ZM7.12 20.45H3.56V9h3.56v11.45ZM22.22 0H1.77C.79 0 0 .77 0 1.73v20.54C0 23.23.79 24 1.77 24h20.45c.98 0 1.78-.77 1.78-1.73V1.73C24 .77 23.2 0 22.22 0Z" />
    </svg>
  );
}

export function SharePanel({ url, viewUrl, title, organization, certificateNumber, issuedAt, expiresAt, status, qrDataUrl }: {
  url: string;
  viewUrl: string;
  title: string;
  organization: string;
  certificateNumber: string;
  issuedAt: string;
  expiresAt: string | null;
  status: EffectiveStatus;
  qrDataUrl: string;
}) {
  const tr = useTr();
  const shareable = canShareToLinkedIn(status);
  const linkedIn = linkedInAddToProfileUrl({ title, organization, issuedAt, expiresAt, verificationUrl: url, certificateNumber });
  const mail = `mailto:?subject=${encodeURIComponent(`Certificate: ${title}`)}&body=${encodeURIComponent(`Verify my "${title}" certificate issued by ${organization}:\n${url}`)}`;

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-4">
        { }
        <img src={qrDataUrl} alt={tr("Verification QR code")} className="h-28 w-28 rounded-lg border border-slate-200 bg-white p-1.5" />
        <div className="min-w-0 flex-1 space-y-2">
          <p className="text-xs font-medium tracking-wide text-slate-500 uppercase">{tr("Verification URL")}</p>
          <div className="flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2 py-1.5">
            <span className="mono flex-1 truncate text-xs text-slate-700">{url}</span>
            <CopyButton value={url} />
          </div>
          <a href={qrDataUrl} download={`${certificateNumber}-qr.png`} className="inline-flex items-center gap-1 text-xs font-medium text-brand-600 hover:text-brand-700">
            <QrCode className="h-3.5 w-3.5" />{" "}{tr("Download QR code")}
          </a>
        </div>
      </div>
      {shareable ? (
        <div>
          <a href={linkedIn} target="_blank" rel="noreferrer" className="btn w-full bg-[#0a66c2] text-white shadow-sm hover:bg-[#004182]">
            <LinkedInIcon className="h-4 w-4" />{tr("Add to LinkedIn profile")}
          </a>
          <p className="mt-1.5 text-xs text-slate-500">{tr("Opens LinkedIn with the certificate filled in under Licenses & certifications. Review it and save.")}</p>
        </div>
      ) : (
        <p className="flex gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
          <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          {status === "replaced"
            ? tr("This certificate was replaced. Share the new certificate instead.")
            : tr("A {0} certificate can't be added to LinkedIn. The verification page shows its current status.", tr(status))}
        </p>
      )}
      <div className="grid grid-cols-2 gap-2">
        <CopyButton value={viewUrl} label={tr("Copy share link")} className="w-full" />
        <a href={mail} className="btn-secondary btn-sm"><Mail className="h-3.5 w-3.5" />{" "}{tr("Email")}</a>
      </div>
    </div>
  );
}
