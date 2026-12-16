import { getTr } from "@/lib/i18n/server";
import Link from "next/link";
import { ArrowRight, Briefcase, Building2, GraduationCap, Landmark, School } from "lucide-react";
import { CheckList, CtaBanner, HeroActions, MarketingHero, SectionHeading } from "@/components/marketing/Marketing";
import { AnalyticsVisual, BulkVisual, ConsoleVisual, ShareVisual, VerificationVisual } from "@/components/marketing/Visuals";
import { cn } from "@/lib/utils";

export async function generateMetadata() {
  const tr = await getTr();
  return { title: tr("Solutions"), description: tr("Digital certificates for training providers, universities, employers and professional bodies.") };
}

const solutions = [
  {
    id: "training",
    icon: School,
    label: "Training providers",
    title: "Training providers & academies",
    text: "Issue course completion certificates the moment learners finish — and let employers check them without calling you.",
    visual: <BulkVisual />,
    points: [
      "Automatic issuance from Moodle, Canvas or any LTI 1.3 platform when a learner passes",
      "Bulk issuance from a spreadsheet after every batch",
      "Branded templates per course, with dynamic grade, duration and date",
      "Expiry reminders so learners come back to renew",
    ],
  },
  {
    id: "universities",
    icon: GraduationCap,
    label: "Universities",
    title: "Universities & schools",
    text: "Put an end to forged degrees and transcripts. Graduates share a link; anyone can confirm it in seconds.",
    visual: <VerificationVisual />,
    points: [
      "Approval workflow and multiple signatories (dean, registrar, controller of examinations)",
      "Digitally signed PDFs and Open Badges 3.0 credentials",
      "A verification portal on your own domain",
      "Certificates in regional languages and scripts",
    ],
  },
  {
    id: "employers",
    icon: Briefcase,
    label: "Employers & HR",
    title: "Employers & HR teams",
    text: "Recognize internal training, compliance and awards — and keep a reliable record for audits.",
    visual: <ConsoleVisual />,
    points: [
      "Recurring issuance for annual compliance and safety training",
      "Recipient directory and groups synced with your team structure",
      "REST API and webhooks to connect your HR system",
      "Immutable audit trail of who issued, changed or revoked what",
    ],
  },
  {
    id: "associations",
    icon: Landmark,
    label: "Professional bodies",
    title: "Professional bodies & associations",
    text: "Membership certificates, licenses and continuing-education credits that members can prove anywhere.",
    visual: <AnalyticsVisual />,
    points: [
      "Revoke or suspend credentials instantly when a license lapses",
      "Replacements that stay linked to the original",
      "Public member profiles with the credentials they choose to show",
      "Verification analytics to see where credentials are checked",
    ],
  },
  {
    id: "events",
    icon: Building2,
    label: "Events",
    title: "Events & conferences",
    text: "Send attendance and speaker certificates to every participant right after the event.",
    visual: <ShareVisual />,
    points: [
      "Upload the attendee list and issue thousands in minutes",
      "Schedule delivery for the closing session",
      "Share to LinkedIn in one click",
      "Free public verification for everyone who receives one",
    ],
  },
];

export default async function SolutionsPage() {
  const tr = await getTr();
  return (
    <>
      <MarketingHero
        eyebrow="Solutions"
        title="Trusted credentials for"
        highlight="every organization that certifies."
        description="Whether you train ten people a month or graduate ten thousand a year, AIVEERA makes your certificates easy to issue and impossible to fake."
      >
        <HeroActions primary={{ href: "/register", label: "Start free" }} secondary={{ href: "/contact", label: "Talk to sales" }} />
      </MarketingHero>

      <section className="relative z-10 -mt-10">
        <div className="mk-container grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          {solutions.map((s) => (
            <a key={s.id} href={`#${s.id}`} className="mk-card mk-card-hover group flex items-center gap-3 p-4">
              <span className="mk-icon h-9 w-9"><s.icon className="h-4.5 w-4.5" /></span>
              <span className="text-[13px] font-semibold text-slate-800 group-hover:text-slate-950">{tr(s.label)}</span>
              <ArrowRight className="ml-auto h-4 w-4 text-slate-300 transition group-hover:translate-x-0.5 group-hover:text-brand-600" />
            </a>
          ))}
        </div>
      </section>

      {solutions.map((s, i) => (
        <section key={s.id} id={s.id} className={cn("mk-section scroll-mt-20", i % 2 === 1 && "border-y border-line bg-canvas")}>
          <div className="mk-container grid items-center gap-12 lg:grid-cols-2 lg:gap-16">
            <div className={cn(i % 2 === 1 && "lg:order-2")}>
              <span className="mk-icon h-11 w-11 bg-brand-600 text-white ring-brand-600"><s.icon className="h-5 w-5" /></span>
              <SectionHeading className="mt-6" title={s.title} description={s.text} />
              <CheckList className="mt-8" items={s.points} />
              <Link href="/register" className="btn-primary btn-lg mt-8">{tr("Get started free")}<ArrowRight className="h-4 w-4" /></Link>
            </div>
            <div className={cn("relative", i % 2 === 1 && "lg:order-1")}>
              <div className="absolute -inset-6 -z-10 rounded-3xl bg-gradient-to-tr from-brand-100/70 via-transparent to-cyan-100/60 blur-2xl" />
              {s.visual}
            </div>
          </div>
        </section>
      ))}

      <CtaBanner />
    </>
  );
}
