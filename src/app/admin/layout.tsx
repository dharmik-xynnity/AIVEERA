import { getTr } from "@/lib/i18n/server";
import Link from "next/link";
import { cookies } from "next/headers";
import { Shell, SIDEBAR_COOKIE, type NavItem, type ShellNotification } from "@/components/layout/Shell";
import { requireSuperAdmin } from "@/lib/auth/session";
import { getDb } from "@/lib/db/store";
import { logoutAction } from "@/app/(auth)/actions";
import { suspiciousActivity } from "@/lib/db/logs";
import { countNewEnquiries, listNewEnquiriesSummary } from "@/lib/services/enquiries";
import { getT } from "@/lib/i18n/server";

export const dynamic = "force-dynamic";

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const tr = await getTr();
  // the layout also wraps My account, where MFA is enrolled — pages enforce the MFA policy themselves
  const { user } = await requireSuperAdmin({ allowWithoutMfa: true });
  const db = await getDb();
  const jar = await cookies();
  const { t } = await getT();
  const pendingOrgs = db.organizations.filter((o) => o.verificationStatus === "pending");
  const openReports = db.fraudReports.filter((r) => r.status === "open" || r.status === "investigating");
  const suspicious = await suspiciousActivity(db.settings.notFoundThreshold);
  const [newEnquiries, newEnquiryCount] = await Promise.all([listNewEnquiriesSummary(10), countNewEnquiries()]);
  const nav: NavItem[] = [
    { href: "/admin", label: t("nav.admin.overview"), icon: "overview" },
    { href: "/admin/organizations", label: t("nav.admin.organizations"), icon: "orgs", section: t("nav.section.management"), badge: pendingOrgs.length || undefined },
    { href: "/admin/enquiries", label: tr("Enterprise enquiries"), icon: "plans", section: t("nav.section.management"), badge: newEnquiryCount || undefined },
    { href: "/admin/users", label: t("nav.admin.users"), icon: "users", section: t("nav.section.management") },
    { href: "/admin/certificates", label: t("nav.certificates"), icon: "certificates", section: t("nav.section.monitoring") },
    { href: "/admin/verifications", label: t("nav.admin.verifications"), icon: "verifications", section: t("nav.section.monitoring"), badge: suspicious.length || undefined },
    { href: "/admin/fraud", label: t("nav.admin.fraud"), icon: "fraud", section: t("nav.section.monitoring"), badge: openReports.length || undefined },
    { href: "/admin/audit", label: t("nav.admin.audit"), icon: "audit", section: t("nav.section.monitoring") },
    { href: "/admin/health", label: t("nav.admin.health"), icon: "health", section: t("nav.section.monitoring") },
    { href: "/admin/deleted", label: tr("Deleted items"), icon: "trash", section: t("nav.section.monitoring") },
    { href: "/admin/templates", label: t("nav.admin.templates"), icon: "templates", section: t("nav.section.system") },
    { href: "/admin/ai", label: t("nav.admin.ai"), icon: "ai", section: t("nav.section.system") },
    { href: "/admin/countries", label: t("nav.admin.countries"), icon: "globe", section: t("nav.section.system") },
    { href: "/admin/categories", label: t("nav.admin.categories"), icon: "categories", section: t("nav.section.system") },
    { href: "/admin/plans", label: t("nav.admin.plans"), icon: "plans", section: t("nav.section.system") },
    { href: "/admin/payments", label: t("nav.admin.payments"), icon: "payments", section: t("nav.section.system") },
    { href: "/admin/transactions", label: t("nav.admin.transactions"), icon: "transactions", section: t("nav.section.system") },
    { href: "/admin/coupons", label: t("nav.admin.coupons"), icon: "coupons", section: t("nav.section.system") },
    { href: "/admin/legal", label: tr("Legal documents"), icon: "legal", section: t("nav.section.system") },
    { href: "/admin/email-templates", label: t("nav.admin.emailTemplates"), icon: "mail", section: t("nav.section.system") },
    { href: "/admin/outbox", label: t("nav.admin.outbox"), icon: "outbox", section: t("nav.section.system") },
    { href: "/admin/settings", label: t("nav.admin.settings"), icon: "settings", section: t("nav.section.system") },
    { href: "/admin/account", label: t("nav.account"), icon: "security", section: t("nav.section.system") },
  ];
  const notifications: ShellNotification[] = [
    ...pendingOrgs.map((o) => ({ id: `org-${o.id}`, title: tr("Organization awaiting approval"), detail: o.name, time: o.createdAt, href: `/admin/organizations/${o.id}`, tone: "warn" as const })),
    ...newEnquiries.map((e) => ({ id: `enq-${e.id}`, title: tr("Enterprise enquiry"), detail: `${e.organizationName} · ${e.workEmail}`, time: e.createdAt, href: "/admin/enquiries", tone: "info" as const })),
    ...openReports.map((r) => ({ id: `fr-${r.id}`, title: tr("Fraud report · {0}", r.status), detail: `${r.reason} · ${r.certificateNumber}`, time: r.createdAt, href: "/admin/fraud", tone: "danger" as const })),
    ...suspicious.slice(0, 5).map((s) => ({ id: `ip-${s.ip}`, title: tr("Suspicious verification activity"), detail: `${s.ip} · ${s.notFound} failed lookups`, time: s.last, href: "/admin/verifications", tone: "danger" as const })),
  ].sort((a, b) => (a.time < b.time ? 1 : -1));
  const banners = !user.mfaEnabled ? (
    <div className="border-b border-brand-200 bg-brand-50 px-6 py-2 text-[13px] text-brand-950">
      {tr("{0} enable multi-factor authentication on this super administrator account. {1}", <b>{tr("Security recommendation:")}</b>, <Link href="/admin/account" className="font-semibold underline">{tr("Set up MFA")}</Link>)}
    </div>
  ) : null;
  return (
    <Shell
      nav={nav}
      homeHref="/admin"
      user={{ name: user.name, email: user.email, role: tr("Super Administrator") }}
      logoutAction={logoutAction}
      banners={banners}
      initialCollapsed={[jar.get(SIDEBAR_COOKIE), jar.get("aivira_sidebar")].some((c) => c?.value === "collapsed")}
      notifications={notifications}
      workspace={{ kind: "platform", name: tr("Platform administration"), subtitle: tr("AIVEERA control plane"), logo: null }}
    >
      {children}
    </Shell>
  );
}
