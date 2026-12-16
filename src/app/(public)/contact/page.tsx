import { getTr } from "@/lib/i18n/server";
import Link from "next/link";
import { ArrowRight, Clock, Flag, LifeBuoy, Mail, ShieldCheck } from "lucide-react";
import { MarketingHero } from "@/components/marketing/Marketing";
import { EnquiryForm } from "@/components/EnterpriseEnquiryModal";
import { getDb } from "@/lib/db/store";

export async function generateMetadata() {
  const tr = await getTr();
  return { title: tr("Contact"), description: tr("Talk to the AIVEERA team about plans, volume pricing, integrations or support.") };
}

export default async function ContactPage() {
  const tr = await getTr();
  const { settings } = await getDb();
  const channels = [
    { icon: Mail, title: "Sales", text: "Plans, volume pricing, enterprise contracts and onboarding.", href: `mailto:${settings.salesEmail}`, cta: settings.salesEmail, external: true },
    { icon: LifeBuoy, title: "Support", text: "Help with your account, issuing or verification.", href: `mailto:${settings.supportEmail}`, cta: settings.supportEmail, external: true },
    { icon: Flag, title: "Report a suspicious certificate", text: "Our trust team investigates every report.", href: "/report", cta: tr("Open a report") },
    { icon: ShieldCheck, title: "Just verifying a certificate?", text: "No need to contact us — verification is instant and free.", href: "/verify", cta: tr("Verify a certificate") },
  ];
  return (
    <>
      <MarketingHero compact eyebrow="Contact" title="Let's talk about" highlight="your certificates." description="Tell us what you issue and how many — we'll help you pick the right plan, set up templates and connect your systems." />
      <section className="relative z-10 -mt-12 pb-20">
        <div className="mk-container grid items-start gap-6 lg:grid-cols-[1.35fr_1fr]">
          <div className="mk-card p-6 shadow-[0_24px_60px_-28px_rgba(8,21,52,0.35)] sm:p-8">
            <h2 className="text-xl font-semibold text-slate-900">{tr("Talk to sales")}</h2>
            <p className="mt-1 text-sm text-slate-500">{tr("Tell us about your needs and our team will reach out shortly.")}</p>
            <p className="mt-3 mb-6 inline-flex items-center gap-1.5 text-xs text-slate-500"><Clock className="h-3.5 w-3.5 text-brand-600" />{tr("We usually reply within one business day.")}</p>
            <EnquiryForm />
          </div>
          <div className="space-y-4">
            {channels.map((c) => (
              <div key={c.title} className="mk-card flex gap-4 p-5">
                <span className="mk-icon"><c.icon className="h-5 w-5" /></span>
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-slate-900">{tr(c.title)}</p>
                  <p className="mt-0.5 text-[13px] text-slate-500">{tr(c.text)}</p>
                  {c.external ? (
                    <a href={c.href} className="link mt-2 inline-block truncate text-[13px]">{c.cta}</a>
                  ) : (
                    <Link href={c.href} className="link mt-2 inline-flex items-center gap-1 text-[13px]">{c.cta}<ArrowRight className="h-3.5 w-3.5" /></Link>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>
    </>
  );
}
