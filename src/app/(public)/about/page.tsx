import { getTr } from "@/lib/i18n/server";
import { Eye, Globe2, HeartHandshake, QrCode, Search, ShieldCheck, Stamp } from "lucide-react";
import { CtaBanner, FeatureGrid, HeroActions, MarketingHero, SectionHeading, StatBand } from "@/components/marketing/Marketing";
import { getDb } from "@/lib/db/store";
import { verificationCount } from "@/lib/db/logs";
import { certificateStats } from "@/lib/services/analytics";
import { formatNumber } from "@/lib/utils";

export async function generateMetadata() {
  const tr = await getTr();
  return { title: tr("About"), description: tr("Why we built AIVEERA: certificates anyone can trust, verified in seconds.") };
}

export default async function AboutPage() {
  const tr = await getTr();
  const db = await getDb();
  const s = certificateStats(db, null);
  const verifications = await verificationCount(null);
  const issuers = db.organizations.filter((o) => o.verificationStatus === "verified").length;

  return (
    <>
      <MarketingHero
        eyebrow="About AIVEERA"
        title="Verify. Trust."
        highlight="Certify."
        description="Paper certificates are easy to forge and slow to check. We built AIVEERA so every achievement can be proven in seconds — by anyone, anywhere, for free."
      >
        <HeroActions primary={{ href: "/register", label: "Start free" }} secondary={{ href: "/contact", label: "Contact us" }} />
      </MarketingHero>

      <StatBand
        items={[
          [formatNumber(s.issued), "Certificates issued"],
          [formatNumber(verifications), "Verifications"],
          [formatNumber(issuers), "Verified issuers"],
          ["24/7", "Public verification"],
        ]}
      />

      <section className="mk-section">
        <div className="mk-container grid items-start gap-12 lg:grid-cols-2 lg:gap-20">
          <div>
            <SectionHeading eyebrow="Our mission" title="Make every credential instantly verifiable" />
            <div className="mt-6 space-y-4 text-base leading-relaxed text-slate-600">
              <p>{tr("Employers, universities and regulators spend days confirming certificates by email and phone — and fake certificates still get through. Honest learners pay the price when their real achievements are doubted.")}</p>
              <p>{tr("AIVEERA gives issuing organizations a simple way to create beautiful, branded certificates that carry their own proof: a unique ID, a QR code and a cryptographic seal. Verification is public and free, so the people who need to trust a certificate can do it in seconds.")}</p>
            </div>
          </div>
          <div className="mk-card p-6 sm:p-8">
            <p className="eyebrow">{tr("How a certificate earns trust")}</p>
            <ol className="mt-6 space-y-6">
              {[
                [Stamp, "Issued by a verified organization", "Every issuer is reviewed before it can issue publicly."],
                [ShieldCheck, "Sealed at issuance", "A cryptographic fingerprint and signature lock the certificate's data."],
                [QrCode, "Carries its own proof", "A unique ID and QR code lead to the official record."],
                [Search, "Checked by anyone", "Employers verify in seconds, for free, without an account."],
              ].map(([I, title, text], i) => {
                const Icon = I as typeof Stamp;
                return (
                  <li key={title as string} className="relative flex gap-4">
                    {i < 3 && <span className="absolute top-10 bottom-[-1.5rem] left-5 w-px bg-line" aria-hidden />}
                    <span className="mk-icon relative bg-white"><Icon className="h-5 w-5" /></span>
                    <div className="pt-1">
                      <p className="text-sm font-semibold text-slate-900">{tr(title as string)}</p>
                      <p className="mt-1 text-[13px] leading-relaxed text-slate-500">{tr(text as string)}</p>
                    </div>
                  </li>
                );
              })}
            </ol>
          </div>
        </div>
      </section>

      <section className="mk-section border-y border-line bg-canvas">
        <div className="mk-container">
          <SectionHeading center eyebrow="What we believe" title="Our principles" />
          <FeatureGrid
            cols={4}
            items={[
              { icon: ShieldCheck, title: "Trust is earned", text: "Every certificate is tamper-evident and every issuer is verified. We never silently change an issued record." },
              { icon: Eye, title: "Verification stays free", text: "Anyone can verify a certificate without an account, and always will." },
              { icon: HeartHandshake, title: "Recipients own their record", text: "Recipients keep their certificates in one place and decide what they share publicly." },
              { icon: Globe2, title: "Built for everyone", text: "Certificates in many languages and scripts, and a console available in English, Hindi, Gujarati, Spanish and French." },
            ]}
          />
        </div>
      </section>

      <CtaBanner title="Ready to issue certificates people can trust?" />
    </>
  );
}
