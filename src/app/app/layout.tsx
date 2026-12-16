import { getTr } from "@/lib/i18n/server";
import Link from "next/link";
import { recentActivity } from "@/lib/db/logs";
import { cookies } from "next/headers";
import { Shell, SIDEBAR_COOKIE, type NavItem, type ShellNotification } from "@/components/layout/Shell";
import { requireOrgSession } from "@/lib/auth/session";
import { hasPermission, ROLE_LABEL } from "@/lib/auth/rbac";
import { getDb } from "@/lib/db/store";
import { getPlan } from "@/lib/services/plans";
import { renewalDue } from "@/lib/services/razorpay";
import { aiAllowance } from "@/lib/ai/credits";
import { AUDIT_ACTION_LABELS } from "@/lib/services/audit";
import { logoutAction } from "@/app/(auth)/actions";
import { OrgSwitch } from "./OrgSwitch";
import type { Permission } from "@/lib/types";
import { getT } from "@/lib/i18n/server";
import { pendingApprovalCount } from "@/lib/services/approvals";
import { pendingSignatureCount, signatoriesOfUser } from "@/lib/services/signatures";
import { userNotifications } from "@/lib/services/notifications";
import { markNotificationsReadAction } from "./notifications-actions";
import { pendingTermsFor } from "@/lib/services/legal";
import { TermsGate } from "./TermsGate";

export const dynamic = "force-dynamic";

function Banner({ tone, children }: { tone: "amber" | "red" | "brand"; children: React.ReactNode }) {
  const cls = {
    amber: "border-amber-200 bg-amber-50 text-amber-900",
    red: "border-red-200 bg-red-50 text-red-900",
    brand: "border-brand-200 bg-brand-50 text-brand-950",
  }[tone];
  return <div className={`border-b px-6 py-2 text-[13px] ${cls}`}>{children}</div>;
}

export default async function ProviderLayout({ children }: { children: React.ReactNode }) {
  const tr = await getTr();
  const { user, org } = await requireOrgSession();
  const db = await getDb();
  const plan = getPlan(db, org);
  const drafts = db.certificates.filter((c) => c.organizationId === org.id && c.status === "draft").length;
  const approvals = hasPermission(user, "certificates.approve") ? pendingApprovalCount(db, org.id) : 0;
  // AV-77: signatories see their own waiting signatures; people who issue see the page to follow up
  const signer = signatoriesOfUser(db, user.id, org.id).length > 0;
  const toSign = signer ? pendingSignatureCount(db, user.id, org.id) : 0;
  const jar = await cookies();
  const { t } = await getT();

  const all: (NavItem & { perm?: Permission })[] = [
    { href: "/app/dashboard", label: t("nav.dashboard"), icon: "dashboard" },
    { href: "/app/certificates", label: t("nav.certificates"), icon: "certificates", section: t("nav.section.issuance"), perm: "certificates.view", badge: drafts || undefined },
    { href: "/app/approvals", label: t("nav.approvals"), icon: "approvals", section: t("nav.section.issuance"), perm: "certificates.approve", badge: approvals || undefined },
    ...(signer || hasPermission(user, "certificates.issue")
      ? [{ href: "/app/signatures", label: t("nav.signatures"), icon: "signatures" as const, section: t("nav.section.issuance"), badge: toSign || undefined }]
      : []),
    { href: "/app/bulk", label: t("nav.bulk"), icon: "bulk", section: t("nav.section.issuance"), perm: "certificates.create" },
    { href: "/app/scheduled", label: tr("Scheduled"), icon: "scheduled", section: t("nav.section.issuance"), perm: "certificates.issue" },
    { href: "/app/templates", label: t("nav.templates"), icon: "templates", section: t("nav.section.issuance"), perm: "templates.manage" },
    { href: "/app/recipients", label: t("nav.recipients"), icon: "recipients", section: t("nav.section.issuance"), perm: "recipients.manage" },
    { href: "/app/analytics", label: t("nav.analytics"), icon: "analytics", section: t("nav.section.insights"), perm: "reports.view" },
    { href: "/app/audit", label: t("nav.audit"), icon: "audit", section: t("nav.section.insights"), perm: "reports.view" },
    { href: "/app/messages", label: t("nav.messages"), icon: "mail", section: t("nav.section.insights"), perm: "reports.view" },
    { href: "/app/team", label: t("nav.team"), icon: "team", section: t("nav.section.organization"), perm: "team.manage" },
    { href: "/app/developers", label: t("nav.developers"), icon: "developers", section: t("nav.section.organization"), perm: "api.manage" },
    { href: "/app/settings", label: t("nav.settings"), icon: "settings", section: t("nav.section.organization"), perm: "org.manage" },
    { href: "/app/account", label: t("nav.account"), icon: "security", section: t("nav.section.organization") },
  ];
  const nav = all.filter((n) => !n.perm || hasPermission(user, n.perm)).map(({ perm: _p, ...n }) => n);

  // personal messages (approval requests and decisions, AV-75) first, then the organization's recent activity
  const personal: ShellNotification[] = (await userNotifications(user.id, org.id, 10)).map((n) => ({
    id: n.id,
    title: tr(n.title),
    detail: n.detail,
    time: n.createdAt,
    href: n.href ?? undefined,
    tone: n.kind === "approval.rejected" ? "danger" : n.kind === "approval.approved" ? "success" : "warn",
    unread: !n.readAt,
  }));
  const notifications: ShellNotification[] = [...personal, ...(await recentActivity(org.id))
    .map((a): ShellNotification => ({
      id: a.id,
      title: tr(AUDIT_ACTION_LABELS[a.action] ?? a.action),
      detail: [a.userName ?? "System", a.certificateNumber].filter(Boolean).join(" · "),
      time: a.createdAt,
      href: a.entityType === "certificate" && a.entityId && a.action !== "certificate.draft_deleted" ? `/app/certificates/${a.entityId}` : undefined,
      tone: /revoked|suspended|failed|rejected/.test(a.action) ? "danger" : /issued|created|approved/.test(a.action) ? "success" : /replaced|updated|approval_requested/.test(a.action) ? "warn" : "info",
    }))];

  const workspaces = (db.memberships ?? [])
    .filter((membership) => membership.userId === user.id && membership.status === "active")
    .map((membership) => db.organizations.find((item) => item.id === membership.organizationId))
    .filter((item) => item != null)
    .map((item) => ({ id: item.id, name: item.name }));
  const banners: React.ReactNode[] = [];
  if (workspaces.length > 1) banners.push(<Banner key="org" tone="brand"><OrgSwitch orgs={workspaces} currentId={org.id} /></Banner>);
  if (db.settings.maintenanceBanner) banners.push(<Banner key="m" tone="amber">{db.settings.maintenanceBanner}</Banner>);
  // AI credits running low (80%+ of this month's allowance) — shown to people who can buy top-ups or change the plan
  const ai = aiAllowance(db, org);
  if (db.aiSettings.enabled && ai.limit > 0 && (ai.percent ?? 0) >= 80 && hasPermission(user, "billing.manage")) {
    banners.push(
      <Banner key="ai" tone={(ai.percent ?? 0) >= 100 ? "red" : "amber"}>
        {(ai.percent ?? 0) >= 100 ? <>{tr("{0} AI features are paused until next month.", <b>{tr("AI credits used up:")}</b>)}</> : <>{tr("{0} {1} of {2} used this month ({3}%).", <b>{tr("AI credits running low:")}</b>, ai.used, ai.limit, ai.percent)}</>}{" "}
        <Link href="/app/settings/billing" className="font-semibold underline">{tr("Buy a top-up or upgrade")}</Link>
      </Banner>,
    );
  }
  // a prepaid plan that ends soon has to be renewed by hand
  const renewal = hasPermission(user, "billing.manage") ? await renewalDue(org.id) : null;
  if (renewal) {
    banners.push(
      <Banner key="renew" tone={renewal.ended ? "red" : "amber"}>
        {renewal.ended ? tr("Your plan ended on {0}. Renew it now to keep your features.", renewal.date) : tr("Your plan ends on {0}.", renewal.date)}{" "}
        <Link href="/app/settings/billing" className="font-semibold underline">{tr("Renew")}</Link>
      </Banner>,
    );
  }
  if (org.verificationStatus === "pending")
    banners.push(
      <Banner key="p" tone="amber">
        {tr("{0} Your organization is under review — you can create templates and drafts; issuing unlocks once approved.", <b>{tr("Verification pending.")}</b>)}
      </Banner>,
    );
  if (org.verificationStatus === "suspended" || org.verificationStatus === "rejected")
    banners.push(
      <Banner key="s" tone="red">
        <b>{tr("Organization {0}.", org.verificationStatus)}</b> {org.verificationNote ?? tr("Certificate issuance is disabled. Contact platform support.")}
      </Banner>,
    );
  if (db.settings.enforceMfaForPrivileged && user.role === "org_admin" && !user.mfaEnabled)
    banners.push(
      <Banner key="mfa" tone="brand">
        {tr("{0} multi-factor authentication is required for administrators. {1}", <b>{tr("Action required:")}</b>, <Link href="/app/account" className="font-semibold underline">{tr("Enable MFA")}</Link>)}
      </Banner>,
    );

  // Terms & Conditions not yet accepted (first sign-in, or a new version that asks for acceptance): blocking window
  const pendingTerms = await pendingTermsFor(user.id);

  return (
    <Shell
      nav={nav}
      homeHref="/app/dashboard"
      user={{ name: user.name, email: user.email, role: ROLE_LABEL[user.role] }}
      logoutAction={logoutAction}
      banners={banners}
      initialCollapsed={[jar.get(SIDEBAR_COOKIE), jar.get("aivira_sidebar")].some((c) => c?.value === "collapsed")}
      notifications={notifications}
      onNotificationsOpened={personal.some((n) => n.unread) ? markNotificationsReadAction : undefined}
      workspace={{
        kind: "org",
        name: org.name,
        logo: org.logo,
        subtitle: (
          <>
            {tr("{0} plan · {1}", plan.name, <span className={org.verificationStatus === "verified" ? "text-emerald-400" : "text-amber-400"}>{tr(org.verificationStatus)}</span>)}
          </>
        ),
      }}
    >
      {children}
      {pendingTerms && (
        <TermsGate
          key={pendingTerms.document.id}
          isUpdate={pendingTerms.isUpdate}
          logoutAction={logoutAction}
          document={{
            id: pendingTerms.document.id,
            version: pendingTerms.document.version,
            title: pendingTerms.document.title,
            content: pendingTerms.document.content,
            changeSummary: pendingTerms.document.changeSummary,
            publishedAt: pendingTerms.document.publishedAt,
          }}
        />
      )}
    </Shell>
  );
}
