import { getTr } from "@/lib/i18n/server";
import Link from "next/link";
import { Activity, ArrowRight, Ban, Database, Eye, FileLock2, Fingerprint, Flag, KeyRound, Lock, Mail, ScrollText, ServerCog, ShieldCheck, UserCheck, Webhook } from "lucide-react";
import { CtaBanner, FeatureGrid, HeroActions, MarketingHero, SectionHeading } from "@/components/marketing/Marketing";
import { VerificationVisual } from "@/components/marketing/Visuals";
import { getDb } from "@/lib/db/store";

export async function generateMetadata() {
  const tr = await getTr();
  return { title: tr("Security"), description: tr("How AIVEERA protects certificates, accounts and data.") };
}

/** Controls in place, by area: what the security page lists in its overview table. */
const controls: [string, string[]][] = [
  ["Authentication", ["bcrypt password hashing", "TOTP multi-factor authentication", "Lockout after repeated failures", "Signed, expiring sessions"]],
  ["Access control", ["Role-based access", "Granular staff permissions", "Scoped, rate-limited API keys", "Issuer verification before public issuing"]],
  ["Integrity", ["SHA-256 certificate fingerprint", "Platform signature at issuance", "PAdES-signed PDFs", "Signed Open Badges 3.0 credentials"]],
  ["Monitoring", ["Append-only audit trail", "Suspicious verification alerts", "Error monitoring", "Public status page"]],
];

export default async function SecurityPage() {
  const tr = await getTr();
  const db = await getDb();
  return (
    <>
      <MarketingHero
        eyebrow="Trust & security"
        title="Built so certificates"
        highlight="can be trusted."
        description="A credential is only worth something if nobody can forge or quietly change it. Security is the core of AIVEERA, not an add-on."
        visual={<VerificationVisual />}
      >
        <HeroActions primary={{ href: "/verify", label: "Verify a certificate" }} secondary={{ href: "/status", label: "System status" }} />
      </MarketingHero>

      <section className="mk-section">
        <div className="mk-container">
          <SectionHeading eyebrow="Certificate integrity" title="Every certificate can prove itself" description="Each certificate is sealed when it is issued. Anyone verifying it sees at once whether it is genuine, current and unchanged." />
          <FeatureGrid
            items={[
              { icon: Fingerprint, title: "Cryptographic fingerprint", text: "The certificate's data is hashed with SHA-256 and sealed with a platform signature at issuance. Any change breaks the seal." },
              { icon: FileLock2, title: "Digitally signed PDFs", text: "Downloaded PDFs carry a digital signature (PAdES) that PDF readers and our PDF verification can check." },
              { icon: ShieldCheck, title: "Verifiable credentials", text: "Open Badges 3.0 credentials are signed with the issuer's own key, published so any wallet or verifier can check them." },
              { icon: Ban, title: "Revocation that shows instantly", text: "Revoked or suspended certificates show their status on every verification, through a published status list." },
              { icon: Eye, title: "Enumeration protection", text: "Certificate IDs are unguessable and lookups are rate limited, with alerts on suspicious verification activity." },
              { icon: UserCheck, title: "Verified issuers", text: "Organizations are reviewed before they can issue publicly, so a certificate's issuer is who it says it is." },
            ]}
          />
        </div>
      </section>

      <section className="mk-section border-y border-line bg-canvas">
        <div className="mk-container">
          <SectionHeading eyebrow="Accounts & data" title="Protecting your organization" />
          <FeatureGrid
            items={[
              { icon: Lock, title: "Strong sign-in", text: "Passwords hashed with bcrypt, multi-factor authentication (TOTP), account lockout after repeated failures." },
              { icon: KeyRound, title: "Least privilege", text: "Role-based access with granular staff permissions, and API keys limited to the scopes you choose." },
              { icon: ScrollText, title: "Append-only audit trail", text: "Every critical action is recorded with the person, time, IP address and before/after values. Records cannot be edited." },
              { icon: Webhook, title: "Signed integrations", text: "Webhooks are signed with HMAC-SHA256 and secrets are never shown again after creation." },
              { icon: ServerCog, title: "Hardened application", text: "Strict Content Security Policy, per-request nonces, rate limiting and protection against requests to private networks." },
              { icon: Database, title: "Data retention controls", text: "Configurable retention for logs, data export for organizations, and soft delete with a recovery window." },
            ]}
          />
        </div>
      </section>

      <section className="mk-section">
        <div className="mk-container">
          <SectionHeading eyebrow="At a glance" title="Security controls" description="The safeguards built into every account, at no extra cost." />
          {/* 1px gaps over the line color draw the dividers at every breakpoint */}
          <div className="mk-card mt-10 grid gap-px overflow-hidden bg-line sm:grid-cols-2 lg:grid-cols-4">
            {controls.map(([area, items]) => (
              <div key={area} className="bg-white p-6">
                <p className="eyebrow">{tr(area)}</p>
                <ul className="mt-4 space-y-2.5">
                  {items.map((item) => (
                    <li key={item} className="flex items-start gap-2 text-[13px] text-slate-700">
                      <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600" />{tr(item)}
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>

          <div className="mt-6 grid gap-5 md:grid-cols-3">
            {[
              { icon: Mail, title: "Report a vulnerability", text: "Found a security issue? Email us with the details and steps to reproduce. We respond to every report.", href: `mailto:${db.settings.supportEmail}?subject=Security%20report`, cta: db.settings.supportEmail, external: true },
              { icon: Flag, title: "Suspect a fake certificate?", text: "If a certificate does not verify, or something about it looks wrong, report it. Our team investigates and informs the issuer.", href: "/report", cta: tr("Report a certificate") },
              { icon: Activity, title: "Service status", text: "Live status of the platform, verification, email delivery and background processing.", href: "/status", cta: tr("View system status") },
            ].map((c) => (
              <div key={c.title} className="mk-card mk-card-hover flex flex-col p-6">
                <span className="mk-icon"><c.icon className="h-5 w-5" /></span>
                <h3 className="mt-5 text-[15px] font-semibold text-slate-900">{tr(c.title)}</h3>
                <p className="mt-2 flex-1 text-sm leading-relaxed text-slate-500">{tr(c.text)}</p>
                {c.external ? (
                  <a href={c.href} className="link mt-4 inline-flex items-center gap-1 text-sm">{c.cta}</a>
                ) : (
                  <Link href={c.href} className="link mt-4 inline-flex items-center gap-1 text-sm">{c.cta}<ArrowRight className="h-3.5 w-3.5" /></Link>
                )}
              </div>
            ))}
          </div>
        </div>
      </section>

      <CtaBanner />
    </>
  );
}
