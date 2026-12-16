import { getTr } from "@/lib/i18n/server";
import {
  Award, BadgeCheck, Ban, CalendarClock, ChartColumn, ClipboardCheck, FileSearch, FileSpreadsheet, Fingerprint, GraduationCap, KeyRound, Languages,
  Layers, Mail, PenLine, QrCode, ScrollText, Sparkles, UserRound, Users, Webhook,
} from "lucide-react";
import { CtaBanner, FeatureSplit, HeroActions, MarketingHero } from "@/components/marketing/Marketing";
import { SectionNav } from "@/components/marketing/SectionNav";
import { AnalyticsVisual, BulkVisual, ConsoleVisual, DesignVisual, ShareVisual, VerificationVisual } from "@/components/marketing/Visuals";

export async function generateMetadata() {
  const tr = await getTr();
  return { title: tr("Features"), description: tr("Design, issue, share and verify tamper-evident digital certificates — templates, bulk issuance, approvals, signatures, LMS integration, Open Badges and a REST API.") };
}

const stages = [
  {
    id: "design",
    eyebrow: "Design",
    title: "Templates that look like your brand",
    text: "Start from more than 250 professional designs or build your own in the visual editor — logos, signatures, seals, custom fonts, backgrounds, borders and dynamic fields.",
    visual: <DesignVisual />,
    items: [
      { icon: Layers, title: "Visual template editor", text: "Drag-and-drop canvas with text effects, images, shapes, QR codes and dynamic fields such as recipient, course and date." },
      { icon: Sparkles, title: "AI design assistant", text: "Rebuild an existing certificate image or PDF as an editable design, write wording, or translate a design into another language." },
      { icon: Languages, title: "Every script", text: "Fonts for Latin, Indic, Arabic, Hebrew, Thai and East Asian scripts, so certificates render correctly in the recipient's language." },
      { icon: BadgeCheck, title: "Your brand everywhere", text: "Colors, logo and email footer per organization, and a verification portal on your own domain." },
    ],
  },
  {
    id: "issue",
    eyebrow: "Issue",
    title: "From one certificate to thousands",
    text: "Issue individually, from a spreadsheet, on a schedule or automatically when a learner completes a course.",
    visual: <BulkVisual />,
    items: [
      { icon: FileSpreadsheet, title: "Bulk issuance", text: "Upload CSV or Excel, map columns, catch duplicates and data problems before issuing, then follow progress live." },
      { icon: ClipboardCheck, title: "Approval before issuing", text: "Route certificates to an approver before they go out. Approvers get a message and decide in one click." },
      { icon: PenLine, title: "Multiple signatories", text: "Collect signatures from several people — team members or external signers via secure emailed links." },
      { icon: CalendarClock, title: "Scheduled & recurring", text: "Send at a set date and time in any timezone, or renew certificates for a group every few months or years." },
      { icon: GraduationCap, title: "LMS integration", text: "Connect Moodle, Canvas and other LTI 1.3 platforms to issue automatically when a learner passes a course." },
      { icon: Users, title: "Recipient directory & groups", text: "Keep recipients, their history and groups in one place, merge duplicates and reuse them for every issuance." },
    ],
  },
  {
    id: "share",
    eyebrow: "Share",
    title: "Credentials recipients actually use",
    text: "Every certificate is delivered with a permanent link, PDF and QR code — and recipients keep everything in their own portal.",
    visual: <ShareVisual />,
    items: [
      { icon: Mail, title: "Branded delivery emails", text: "Send certificates by email from your organization, with reminders before they expire." },
      { icon: Award, title: "Open Badges 3.0", text: "Each certificate is also a signed, standards-based verifiable credential that works in digital wallets." },
      { icon: UserRound, title: "Recipient portal", text: "Recipients see every certificate issued to them across organizations, and choose what their public profile shows." },
      { icon: QrCode, title: "QR on every certificate", text: "The printed QR code opens the official verification page — paper and digital copies stay checkable." },
    ],
  },
  {
    id: "verify",
    eyebrow: "Verify",
    title: "Anyone can verify in seconds",
    text: "Verification is public, free and requires no account. Employers scan the QR code, open the link, enter the ID or upload the PDF.",
    visual: <VerificationVisual />,
    items: [
      { icon: QrCode, title: "QR, link, ID or PDF", text: "Four ways to verify, all leading to the official page with live status — valid, expired, revoked or replaced." },
      { icon: Fingerprint, title: "Tamper-evident", text: "A SHA-256 fingerprint, a platform signature and a digitally signed PDF show whether anything was changed." },
      { icon: FileSearch, title: "PDF verification", text: "Upload a certificate PDF to check its digital signature and confirm it matches the record on file." },
      { icon: Ban, title: "Revoke & replace", text: "Revocations show instantly. Replacements stay linked to the original, so nothing is ever silently changed." },
    ],
  },
  {
    id: "manage",
    eyebrow: "Manage",
    title: "Control, insight and integration",
    text: "Run credentials across teams with permissions, a full audit trail, analytics and APIs.",
    visual: <AnalyticsVisual />,
    items: [
      { icon: ChartColumn, title: "Verification analytics", text: "See how often certificates are verified, by which method, from which device and region." },
      { icon: ScrollText, title: "Immutable audit trail", text: "Every issue, download, verification and revocation is recorded with who, when, where and what changed." },
      { icon: KeyRound, title: "REST API", text: "Issue and verify from HR, LMS and student systems with scoped, rate-limited API keys." },
      { icon: Webhook, title: "Signed webhooks", text: "Receive issued, revoked, replaced and verified events signed with HMAC-SHA256, with automatic retries." },
    ],
  },
];

export default async function FeaturesPage() {
  const tr = await getTr();
  return (
    <>
      <MarketingHero
        eyebrow="Platform"
        title="Everything to run your"
        highlight="credential lifecycle."
        description="Design, issue, share and verify digital certificates that can't be faked — in one platform built for training providers, universities, employers and professional bodies."
        visual={<ConsoleVisual />}
      >
        <HeroActions primary={{ href: "/register", label: "Start free" }} secondary={{ href: "/pricing", label: "See pricing" }} />
      </MarketingHero>

      <SectionNav label={tr("Feature sections")} items={stages.map((s) => ({ id: s.id, label: tr(s.eyebrow) }))} />

      {stages.map((s, i) => (
        <FeatureSplit key={s.id} id={s.id} eyebrow={`0${i + 1} · ${s.eyebrow}`} title={s.title} text={s.text} items={s.items} visual={s.visual} reverse={i % 2 === 1} tinted={i % 2 === 1} />
      ))}

      <CtaBanner />
    </>
  );
}
