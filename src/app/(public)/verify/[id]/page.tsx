import { getTr } from "@/lib/i18n/server";
import Link from "next/link";
import {
  BadgeCheck, Ban, CircleCheck, CircleX, Clock, Download, Eye, Fingerprint, Flag, Hourglass, PauseCircle, PenLine, Replace, ShieldAlert, ShieldCheck, TriangleAlert,
} from "lucide-react";
import { BrandMark, OrgAvatar } from "@/components/ui";
import { VerifySearch } from "@/components/VerifySearch";
import { getClientInfo } from "@/lib/security";
import { publicSignatories, verifyCertificate } from "@/lib/services/verification";
import type { VerificationMethod } from "@/lib/types";
import { formatDate, formatDateTime, formatFingerprint } from "@/lib/utils";
import { getDb } from "@/lib/db/store";
import { publicAgentAvailable } from "@/lib/ai/agents";
import { VerificationAssistant } from "@/components/ai/PublicAi";
import { getT } from "@/lib/i18n/server";
import { richText } from "@/lib/i18n";
import { certificatePageMetadata } from "@/lib/certificate/share-preview";

/** Title, description and preview image when the verification link is shared (LinkedIn, email, chat apps). */
export async function generateMetadata({ params }: { params: Promise<{ id: string }> }) {
  return certificatePageMetadata((await params).id, "Verification result");
}

const METHODS: Record<string, VerificationMethod> = { qr: "qr", id: "id", url: "url", link: "url", pdf: "pdf" };

const HERO = {
  valid: { icon: ShieldCheck, bg: "from-emerald-600 to-emerald-500", ring: "ring-emerald-200", text: "text-emerald-700" },
  expired: { icon: Hourglass, bg: "from-amber-600 to-amber-500", ring: "ring-amber-200", text: "text-amber-700" },
  revoked: { icon: Ban, bg: "from-red-700 to-red-600", ring: "ring-red-200", text: "text-red-700" },
  replaced: { icon: Replace, bg: "from-violet-700 to-violet-600", ring: "ring-violet-200", text: "text-violet-700" },
  suspended: { icon: PauseCircle, bg: "from-amber-600 to-orange-500", ring: "ring-amber-200", text: "text-amber-700" },
  invalid: { icon: ShieldAlert, bg: "from-red-700 to-rose-600", ring: "ring-red-200", text: "text-red-700" },
  not_found: { icon: CircleX, bg: "from-slate-800 to-slate-700", ring: "ring-slate-200", text: "text-slate-700" },
} as const;

export default async function VerifyResult({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string>> }) {
  const tr = await getTr();
  const { id } = await params;
  const sp = await searchParams;
  const { t } = await getT();
  const client = await getClientInfo();
  const outcome = await verifyCertificate(id, METHODS[sp.s ?? ""] ?? "url", client);

  if (outcome.throttled) {
    return (
      <section className="mx-auto max-w-xl px-4 py-24 text-center">
        <Clock className="mx-auto h-12 w-12 text-amber-500" />
        <h1 className="mt-4 text-2xl font-semibold">{t("verify.throttled")}</h1>
        <p className="mt-2 text-slate-500">{t("verify.throttledBody")}</p>
      </section>
    );
  }

  const c = outcome.certificate;
  const org = outcome.organization;
  const hero = {
    ...HERO[outcome.result],
    title: t(`verify.result.${outcome.result}`),
    sub: t(`verify.result.${outcome.result}Sub`),
    label: t(`verify.label.${outcome.result}`),
  };
  const Icon = hero.icon;
  const brand = org?.branding.primaryColor ?? "#1d4ed8";
  const db = await getDb();
  const category = c ? db.categories.find((x) => x.slug === c.type)?.name ?? c.type : null;
  const aiAssistant = publicAgentAvailable(db, "verification-assistant");
  const signatories = c ? publicSignatories(c) : [];
  const showReason = c?.status === "revoked" && c.revocationPublic && (org?.settings.publicRevocationReason ?? true);

  return (
    <section className="bg-slate-50 pb-20">
      <div className={`bg-gradient-to-br ${hero.bg} text-white`}>
        <div className="mx-auto max-w-4xl px-4 pt-12 pb-24 text-center sm:px-6">
          <span className="mx-auto flex h-20 w-20 items-center justify-center rounded-full bg-white/15 ring-8 ring-white/10"><Icon className="h-10 w-10" /></span>
          <h1 className="mt-5 text-3xl font-semibold tracking-tight sm:text-4xl">{outcome.result === "valid" ? "✓ " : outcome.result === "not_found" || outcome.result === "invalid" ? "✕ " : "⚠ "}{hero.title}</h1>
          <p className="mx-auto mt-2 max-w-xl text-white/85">{hero.sub}</p>
          <p className="mono mt-4 inline-block rounded-full bg-black/15 px-4 py-1.5 text-sm">{outcome.certificateNumber}</p>
        </div>
      </div>

      <div className="mx-auto -mt-16 max-w-4xl px-4 sm:px-6">
        {!c ? (<div className="card p-8">
            <h2 className="text-lg font-semibold">{t("verify.reasons")}</h2>
            <ul className="mt-3 list-disc space-y-1.5 pl-5 text-sm text-slate-600">
              <li>{t("verify.reason1")}</li>
              <li>{t("verify.reason2")}</li>
              <li>{t("verify.reason3")}</li>
            </ul>
            <p className="mt-5 rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
              <TriangleAlert className="mr-1 inline h-4 w-4" /> {t("verify.unverifiedWarning")}{" "}
              <Link href={`/report?id=${outcome.certificateNumber}`} className="font-semibold underline">{t("verify.reportIt")}</Link>
            </p>
            <div className="mt-6"><p className="mb-2 text-sm font-medium text-slate-700">{t("verify.checkAnother")}</p><VerifySearch compact aiDocument={publicAgentAvailable(db, "document-reader")} /></div>
          </div>) : (<div className="card overflow-hidden">
            <div className="h-1.5" style={{ background: brand }} />
            <div className="flex flex-col gap-4 border-b border-slate-100 p-6 sm:flex-row sm:items-center">
              <OrgAvatar name={org?.name ?? "?"} logo={org?.logo ?? null} size={56} />
              <div className="flex-1">
                <p className="text-xs font-medium tracking-wide text-slate-500 uppercase">{t("verify.issuedBy")}</p>
                <p className="text-lg font-semibold text-slate-900">{org?.name}</p>
                <p className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                  {org?.verificationStatus === "verified" ? <span className="inline-flex items-center gap-1 font-medium text-emerald-700"><BadgeCheck className="h-3.5 w-3.5" /> {t("verify.verifiedIssuer")}</span> : <span className="text-amber-700">{t("verify.issuerStatus", { status: org?.verificationStatus ?? "" })}</span>}
                  <span>· {org?.orgCode}</span>
                  {org?.website && <a href={org.website} className="hover:underline" target="_blank" rel="noreferrer nofollow">· {org.website.replace(/^https?:\/\//, "")}</a>}
                </p>
              </div>
              <span className={`rounded-full px-4 py-1.5 text-sm font-bold tracking-wider ring-1 ${hero.ring} ${hero.text}`}>{tr(hero.label)}</span>
            </div>

            {outcome.replacement && (<div className="flex flex-wrap items-center justify-between gap-3 border-b border-violet-100 bg-violet-50 px-6 py-4 text-sm text-violet-900">
                <span><Replace className="mr-1 inline h-4 w-4" /> <b>{t("verify.replacedNotice")}</b> {t("verify.activeIs", { number: outcome.replacement.certificateNumber })}</span>
                <Link href={`/verify/${outcome.replacement.certificateNumber}?s=link`} className="btn-primary btn-sm bg-violet-600 hover:bg-violet-700">{t("verify.verifyReplacement")}</Link>
              </div>)}
            {outcome.replaces && (<div className="border-b border-slate-100 bg-slate-50 px-6 py-3 text-xs text-slate-600">{richText(t("verify.replaces"), { number: <Link key="n" className="mono underline" href={`/verify/${outcome.replaces.certificateNumber}?s=link`}>{outcome.replaces.certificateNumber}</Link> })}</div>)}
            {c.status === "revoked" && (<div className="border-b border-red-100 bg-red-50 px-6 py-4 text-sm text-red-900">
                <b>{t("verify.revokedOn", { date: formatDate(c.revokedAt, true) })}</b> {showReason ? t("verify.reason", { reason: c.revocationReason ?? "" }) : t("verify.noReason")}
              </div>)}

            <dl className="grid gap-x-8 gap-y-5 p-6 sm:grid-cols-2">
              {[
                [t("verify.field.id"), <span key="id" className="mono">{c.certificateNumber}</span>],
                [t("verify.field.recipient"), c.recipientName],
                [t("verify.field.certificate"), c.title],
                [t("verify.field.type"), category],
                [t("verify.field.issued"), formatDate(c.issuedAt, true)],
                [t("verify.field.expires"), c.expiresAt ? formatDate(c.expiresAt, true) : t("verify.field.noExpiry")],
                ...(c.grade ? [[t("verify.field.grade"), c.grade]] : []),
                ...(c.credentialLevel ? [[t("verify.field.level"), c.credentialLevel]] : []),
                [t("verify.field.signatory"), `${c.issuerName}${c.issuerDesignation ? `, ${c.issuerDesignation}` : ""}`],
                [t("verify.field.status"), <span key="st" className={`font-semibold ${hero.text}`}>{tr(hero.label)}</span>],
                [t("verify.field.checked"), formatDateTime(outcome.checkedAt)],
              ].map(([k, v]) => (
                <div key={k as string}>
                  <dt className="text-xs font-medium tracking-wide text-slate-500 uppercase">{tr(k)}</dt>
                  <dd className="mt-1 text-[15px] text-slate-900">{tr(v)}</dd>
                </div>
              ))}
            </dl>

            {signatories.length > 0 && (<div className="mx-6 mb-6">
                <p className="flex items-center gap-2 text-xs font-medium tracking-wide text-slate-500 uppercase"><PenLine className="h-3.5 w-3.5" /> {t("verify.signatures")}</p>
                <ul className="mt-2 grid gap-3 sm:grid-cols-2">
                  {signatories.map((s) => (
                    <li key={`${s.name}-${s.signedAt}`} className="rounded-xl border border-slate-200 bg-white p-3">
                      <p className="font-semibold text-slate-900">{s.name}</p>
                      {s.designation && <p className="text-sm text-slate-600">{s.designation}</p>}
                      <p className="mt-1 flex items-center gap-1 text-xs text-emerald-700"><CircleCheck className="h-3.5 w-3.5" /> {t("verify.signedOn", { date: formatDateTime(s.signedAt) })}</p>
                    </li>
                  ))}
                </ul>
              </div>)}

            <div className="mx-6 mb-6 rounded-xl border border-slate-200 bg-slate-50 p-4">
              <p className="flex items-center gap-2 text-sm font-semibold text-slate-800"><Fingerprint className="h-4 w-4 text-brand-600" /> {t("verify.integrity")}</p>
              <div className="mt-3 grid gap-2 text-xs text-slate-600 sm:grid-cols-2">
                <p className="flex items-center gap-2">{outcome.integrity?.fingerprintMatches ? <CircleCheck className="h-4 w-4 text-emerald-600" /> : <CircleX className="h-4 w-4 text-red-600" />} {t("verify.integrityHash")}</p>
                <p className="flex items-center gap-2">{outcome.integrity?.signatureValid ? <CircleCheck className="h-4 w-4 text-emerald-600" /> : <CircleX className="h-4 w-4 text-red-600" />} {t("verify.integritySignature")}</p>
              </div>
              <p className="mono mt-3 text-[11px] break-all text-slate-500">{formatFingerprint(c.certificateHash)}</p>
            </div>

            <div className="flex flex-wrap gap-2 border-t border-slate-100 bg-slate-50/60 px-6 py-4">
              <Link href={`/c/${c.certificateNumber}`} className="btn-primary" style={{ background: brand }}><Eye className="h-4 w-4" /> {t("verify.view")}</Link>
              <a href={`/api/certificates/${c.certificateNumber}/pdf`} target="_blank" className="btn-secondary" rel="noreferrer"><Download className="h-4 w-4" />{" "}{tr("PDF")}</a>
              <Link href={`/report?id=${c.certificateNumber}`} className="btn-ghost ml-auto text-slate-500"><Flag className="h-4 w-4" /> {t("verify.concern")}</Link>
            </div>
          </div>)}
        {c && aiAssistant && <VerificationAssistant certificateNumber={c.certificateNumber} brand={brand} />}
        {!org?.branding.hidePoweredBy && (<div className="mt-6 flex flex-col items-center gap-2 text-center text-xs text-slate-500">
            <span className="inline-flex items-center gap-2 rounded-full border border-slate-200 bg-white px-3 py-1.5 shadow-sm"><BrandMark size={20} /><span className="font-semibold text-brand-950">{t("verify.verifiedBy")}</span><span className="text-slate-400">·</span><span className="font-semibold tracking-[0.18em] text-slate-500">{tr("VERIFY. TRUST. CERTIFY.")}</span></span>
            {t("verify.latest")}
          </div>)}
      </div>
    </section>
  );
}
