import { getTr } from "@/lib/i18n/server";
import Link from "next/link";
import { headers } from "next/headers";
import {
  ArrowRight, BadgeCheck, Ban, Building2, ChartColumn, FileSpreadsheet, Fingerprint, KeyRound, Layers, Lock, QrCode, ScrollText, ShieldCheck, Webhook,
} from "lucide-react";
import { VerifySearch } from "@/components/VerifySearch";
import { OrgAvatar } from "@/components/ui";
import { getDb } from "@/lib/db/store";
import { publicAgentAvailable } from "@/lib/ai/agents";
import { verificationCount } from "@/lib/db/logs";
import { certificateStats } from "@/lib/services/analytics";
import { formatNumber } from "@/lib/utils";

export default async function Landing() {
  const tr = await getTr();
  const db = await getDb();
  const aiDocument = publicAgentAvailable(db, "document-reader");
  const host = (await headers()).get("host")?.split(":")[0] ?? "";
  const brandedOrg = db.organizations.find((o) => o.customDomain === host && o.customDomainVerified);
  if (brandedOrg) {
    // Custom verification domain (SRS §29): verify.organization.com shows a branded verification portal
    return (
      <section className="mx-auto max-w-3xl px-4 py-20 text-center">
        <div className="flex justify-center"><OrgAvatar name={brandedOrg.name} logo={brandedOrg.logo} size={64} /></div>
        <h1 className="mt-6 text-3xl font-semibold" style={{ color: brandedOrg.branding.primaryColor }}>{brandedOrg.branding.verifyHeadline || tr("{0} credential verification", brandedOrg.name)}</h1>
        <p className="mt-3 text-slate-500">{tr("Enter a certificate ID or scan its QR code to confirm authenticity.")}</p>
        <div className="mt-8"><VerifySearch aiDocument={aiDocument} /></div>
      </section>
    );
  }
  const s = certificateStats(db, null);
  const verifications = await verificationCount(null);
  const orgs = db.organizations.filter((o) => o.verificationStatus === "verified").length;

  const features = [
    { icon: Layers, title: tr("Template designer"), text: "Branded templates with logos, signatures, seals, custom fonts, colors, borders and backgrounds." },
    { icon: FileSpreadsheet, title: tr("Bulk issuance"), text: "Upload CSV or Excel, map fields, validate, detect duplicates, preview and issue thousands asynchronously." },
    { icon: QrCode, title: tr("QR & verification URLs"), text: "Every certificate gets an unguessable ID, a QR code and a permanent public verification link." },
    { icon: Fingerprint, title: tr("Tamper-evident fingerprints"), text: "Canonical data is hashed with SHA-256 and sealed with a platform signature at issuance." },
    { icon: Ban, title: tr("Revoke & replace"), text: "Revocations reflect instantly. Replacements stay linked to originals — nothing is ever silently changed." },
    { icon: ChartColumn, title: tr("Verification analytics"), text: "See who verifies, how (QR, link, ID, API), when, from which device and region — privacy-first." },
    { icon: KeyRound, title: tr("REST API & API keys"), text: "Integrate verification into HR, LMS and university systems with scoped, rate-limited keys." },
    { icon: Webhook, title: tr("Signed webhooks"), text: "Receive certificate.issued, revoked, replaced and verified events signed with HMAC-SHA256." },
    { icon: ScrollText, title: tr("Immutable audit trail"), text: "Every critical action — issue, download, verify, revoke — recorded with actor, IP and before/after values." },
  ];

  return (
    <>
      <section className="relative overflow-hidden bg-ink text-white">
        <div className="bg-grid absolute inset-0 opacity-30" />
        <div className="absolute -top-32 left-1/4 h-[28rem] w-[28rem] rounded-full bg-brand-600/30 blur-3xl" />
        <div className="absolute right-0 -bottom-40 h-[24rem] w-[24rem] rounded-full bg-cyan-500/20 blur-3xl" />
        <div className="relative mx-auto max-w-7xl px-4 pt-20 pb-24 sm:px-6 lg:pt-28">
          <div className="mx-auto max-w-3xl text-center">
            <span className="inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/5 px-3 py-1 text-xs font-medium text-brand-200">
              <ShieldCheck className="h-3.5 w-3.5" />{" "}{tr("VERIFY. TRUST. CERTIFY.")}
            </span>
            <h1 className="mt-6 text-4xl leading-tight font-semibold tracking-tight text-balance sm:text-6xl">
              {tr("Issue certificates that {0}", <span className="bg-gradient-to-r from-brand-300 to-cyan-300 bg-clip-text text-transparent">{tr("can't be faked.")}</span>)}
            </h1>
            <p className="mx-auto mt-5 max-w-2xl text-lg text-slate-300">
              {tr("AIVEERA gives every certificate a unique ID, QR code and cryptographic fingerprint. Anyone can verify authenticity in seconds — no account required.")}
            </p>
          </div>
          <div className="mx-auto mt-10 max-w-2xl text-slate-900">
            <VerifySearch aiDocument={aiDocument} />
            <p className="mt-3 text-center text-xs text-slate-400">{tr("Enter the ID printed on the certificate, or scan its QR code.")}</p>
          </div>
          <div className="mx-auto mt-14 grid max-w-3xl grid-cols-2 gap-6 text-center sm:grid-cols-4">
            {[[formatNumber(s.issued), "Certificates issued"], [formatNumber(verifications), "Verifications"], [formatNumber(orgs), "Verified issuers"], ["99.9%", "Uptime target"]].map(([v, l]) => (
              <div key={l}><p className="text-2xl font-semibold">{tr(v)}</p><p className="text-xs text-slate-400">{tr(l)}</p></div>
            ))}
          </div>
        </div>
      </section>

      <section className="border-b border-slate-200 bg-white">
        <div className="mx-auto grid max-w-7xl gap-6 px-4 py-8 text-sm sm:grid-cols-2 sm:px-6 lg:grid-cols-4">
          {[
            [Fingerprint, "Tamper-evident", "SHA-256 fingerprint & platform signature"],
            [ScrollText, "Fully auditable", "Append-only audit trail of every action"],
            [Lock, "Secure by default", "RBAC, MFA, rate limiting, CSP"],
            [KeyRound, "Integration-ready", "REST API, scoped keys, signed webhooks"],
          ].map(([I, t, d]) => {
            const Icon = I as typeof Lock;
            return (
              <div key={t as string} className="flex items-start gap-3">
                <span className="rounded-lg bg-brand-50 p-2 text-brand-700"><Icon className="h-5 w-5" /></span>
                <span><span className="block font-semibold text-slate-900">{tr(t as string)}</span><span className="text-slate-500">{tr(d as string)}</span></span>
              </div>
            );
          })}
        </div>
      </section>

      <section className="border-b border-slate-100 bg-slate-50 py-16">
        <div className="mx-auto max-w-7xl px-4 sm:px-6">
          <p className="text-center text-sm font-semibold tracking-wider text-brand-600 uppercase">{tr("How it works")}</p>
          <div className="mt-8 grid gap-4 sm:grid-cols-5">
            {[["Create", "Design a branded template", Layers], ["Issue", "Generate ID, QR & fingerprint", BadgeCheck], ["Share", "Email, link, PDF or LinkedIn", ArrowRight], ["Scan", "QR opens the official page", QrCode], ["Verify", "Instant status & integrity", ShieldCheck]].map(([t, d, I], i) => {
              const Icon = I as typeof Layers;
              return (
                <div key={t as string} className="card relative p-5 text-center">
                  <span className="absolute top-3 left-3 text-xs font-semibold text-slate-300">0{i + 1}</span>
                  <span className="mx-auto flex h-11 w-11 items-center justify-center rounded-xl bg-brand-50 text-brand-600"><Icon className="h-5 w-5" /></span>
                  <p className="mt-3 font-semibold">{tr(t as string)}</p>
                  <p className="mt-1 text-xs text-slate-500">{tr(d as string)}</p>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      <section id="features" className="py-20">
        <div className="mx-auto max-w-7xl px-4 sm:px-6">
          <div className="max-w-2xl">
            <h2 className="text-3xl font-semibold tracking-tight">{tr("Everything to run your credential lifecycle")}</h2>
            <p className="mt-3 text-slate-500">{tr("From the first template to millions of verifications — built for training institutes, universities, HR teams and professional bodies.")}</p>
          </div>
          <div className="mt-12 grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
            {features.map((f) => (
              <div key={f.title} className="rounded-xl border border-slate-200 p-6 transition hover:border-brand-200 hover:shadow-lg hover:shadow-brand-600/5">
                <f.icon className="h-6 w-6 text-brand-600" />
                <h3 className="mt-4 font-semibold">{tr(f.title)}</h3>
                <p className="mt-2 text-sm text-slate-500">{tr(f.text)}</p>
              </div>
            ))}
          </div>
          <div className="mt-10 text-center">
            <Link href="/features" className="inline-flex items-center gap-1.5 text-sm font-semibold text-brand-600 hover:text-brand-700">{tr("Explore all features")} <ArrowRight className="h-4 w-4" /></Link>
          </div>
        </div>
      </section>

      <section className="bg-ink py-20 text-white">
        <div className="mx-auto grid max-w-7xl items-center gap-12 px-4 sm:px-6 lg:grid-cols-2">
          <div>
            <h2 className="text-3xl font-semibold tracking-tight">{tr("Security by design")}</h2>
            <ul className="mt-8 space-y-4 text-sm text-slate-300">
              {[
                [Lock, "bcrypt password hashing, MFA (TOTP) for privileged accounts, account lockout"],
                [ShieldCheck, "Role-based access control with granular staff permissions"],
                [Fingerprint, "SHA-256 fingerprint + HMAC platform signature on every issued certificate"],
                [Ban, "Certificate ID enumeration protection & per-IP rate limiting"],
                [ScrollText, "Append-only audit logs; issued certificates are never deleted"],
                [Building2, "Issuer verification: only approved organizations can issue publicly"],
              ].map(([I, t], i) => {
                const Icon = I as typeof Lock;
                return <li key={i} className="flex gap-3"><Icon className="mt-0.5 h-4 w-4 shrink-0 text-brand-300" />{tr(t as string)}</li>;
              })}
            </ul>
          </div>
          <div className="rounded-xl border border-white/10 bg-black/40 p-8">
            <p className="text-lg font-semibold">{tr("Verification stays public. Integration details do not.")}</p>
            <p className="mt-3 text-sm leading-relaxed text-slate-300">{tr("Anyone can confirm a certificate. API keys, signing secrets, and system configuration are available only inside a signed-in console.")}</p>
          </div>
        </div>
      </section>

      <section className="py-20">
        <div className="mx-auto max-w-4xl px-4 text-center sm:px-6">
          <h2 className="text-3xl font-semibold tracking-tight">{tr("Start issuing verifiable certificates today")}</h2>
          <p className="mt-3 text-slate-500">{tr("Free plan includes 50 certificates per month, public verification and PDF downloads.")}</p>
          <div className="mt-8 flex justify-center gap-3">
            <Link href="/register" className="btn-primary px-6 py-3 text-base">{tr("Create free account")}</Link>
            <Link href="/pricing" className="btn-secondary px-6 py-3 text-base">{tr("Compare plans")}</Link>
          </div>
        </div>
      </section>
    </>
  );
}
