import { getTr } from "@/lib/i18n/server";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ActionButton } from "@/components/ActionButton";
import { Badge, DescriptionList, OrgAvatar, PageHeader, StatCard, StatusBadge } from "@/components/ui";
import { requireSuperAdmin } from "@/lib/auth/session";
import { ROLE_LABEL } from "@/lib/auth/rbac";
import { getDb } from "@/lib/db/store";
import { assignablePlans, isBuiltinPlan } from "@/lib/services/plans";
import { verificationCount } from "@/lib/db/logs";
import { certificateStats } from "@/lib/services/analytics";
import { countryName } from "@/lib/services/countries";
import { effectiveStatus } from "@/lib/certificate/status";
import { formatDate, formatNumber, timeAgo } from "@/lib/utils";
import { setOrgPlanAction, setOrgStatusAction } from "../../actions";
import { OrgReviewPanel } from "@/components/ai/AiPanels";
import { AiCreditMeter } from "@/components/ai/AiCreditMeter";
import { aiAllowance, creditPriceList } from "@/lib/ai/credits";
import { OrgExtraCreditsForm } from "../../ai/CostForms";
import { DeleteOrganization } from "./DeleteOrganization";
import { EnterpriseContractCard } from "./EnterpriseContractCard";
import { activeContractFor } from "@/lib/services/contracts";
import { agentAvailable } from "@/lib/ai/agents";

export async function generateMetadata() {
  return { title: (await getTr())("Organization") };
}

export default async function AdminOrgDetail({ params }: { params: Promise<{ id: string }> }) {
  const tr = await getTr();
  const { id } = await params;
  await requireSuperAdmin();
  const db = await getDb();
  const o = db.organizations.find((x) => x.id === id);
  if (!o) notFound();
  const s = certificateStats(db, o.id);
  const verifications = await verificationCount(o.id);
  const contract = await activeContractFor(o.id);
  const users = db.users.filter((u) => u.organizationId === o.id);
  const certs = db.certificates.filter((c) => c.organizationId === o.id).sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1)).slice(0, 15);
  const reports = db.fraudReports.filter((r) => certs.some((c) => c.certificateNumber === r.certificateNumber));
  return (
    <div>
      <PageHeader
        breadcrumb={[{ label: tr("Organizations"), href: "/admin/organizations" }, { label: o.name }]}
        title={<span className="flex items-center gap-3"><OrgAvatar name={o.name} logo={o.logo} size={40} />{o.name}<Badge tone={o.verificationStatus === "verified" ? "green" : o.verificationStatus === "pending" ? "amber" : "red"} dot>{o.verificationStatus}</Badge></span>}
        description={o.verificationNote ?? o.description}
        actions={
          <>
            {o.verificationStatus !== "verified" && <ActionButton className="btn-primary" action={setOrgStatusAction.bind(null, o.id, "verified")} confirmText="Approve this organization?">{tr("Approve & verify")}</ActionButton>}
            {o.verificationStatus === "pending" && <ActionButton className="btn-secondary" action={setOrgStatusAction.bind(null, o.id, "rejected")} promptText="Reason for rejection:">{tr("Reject")}</ActionButton>}
            {o.verificationStatus !== "suspended" && <ActionButton className="btn-danger" action={setOrgStatusAction.bind(null, o.id, "suspended")} promptText="Reason for suspension (users will be signed out):">{tr("Suspend")}</ActionButton>}
          </>
        }
      />
      {o.verificationStatus !== "verified" && agentAvailable(db, "org-reviewer") && <OrgReviewPanel orgId={o.id} />}
      <div className="grid gap-4 sm:grid-cols-4">
        <StatCard label={tr("Certificates")} value={formatNumber(s.issued)} hint={tr("{0} drafts", s.drafts)} />
        <StatCard label={tr("Active")} value={formatNumber(s.active)} tone="green" />
        <StatCard label={tr("Revoked")} value={formatNumber(s.revoked)} tone="red" />
        <StatCard label={tr("Verifications")} value={formatNumber(verifications)} tone="violet" />
      </div>
      <div className="mt-6 grid gap-6 xl:grid-cols-3">
        <div className="card card-body">
          <DescriptionList cols={1} items={[
            { label: tr("Organization ID"), value: <span className="mono">{o.orgCode}</span> }, { label: tr("Website"), value: o.website || "—" },
            { label: tr("Email"), value: o.email || "—" }, { label: tr("Phone"), value: o.phone || "—" }, { label: tr("Address"), value: o.address || "—" }, { label: tr("Country"), value: countryName(db, o.country) || "—" },
            { label: tr("Registration no."), value: o.registrationNumber || "—" }, { label: tr("Custom domain"), value: o.customDomain ? `${o.customDomain} (${o.customDomainVerified ? "verified" : "unverified"})` : "—" },
            { label: tr("Registered"), value: formatDate(o.createdAt, true) },
          ]} />
          <div className="mt-5 border-t border-slate-100 pt-4">
            <AiCreditMeter allowance={aiAllowance(db, o)} prices={creditPriceList(db)} className="mb-0 border-0 p-0 shadow-none" />
            <OrgExtraCreditsForm orgId={o.id} value={o.aiExtraCredits ?? 0} />
          </div>
          <div className="mt-5 border-t border-slate-100 pt-4">
            <p className="label">{tr("Subscription plan")}</p>
            <div className="flex flex-wrap gap-1.5">
              {assignablePlans(db, o.planId).map((p) => p.id === o.planId ? <Badge key={p.id} tone="blue">{p.status === "active" ? tr("{0} (current)", p.name) : tr("{0} (current · no longer offered)", p.name)}</Badge> : (
                <ActionButton key={p.id} action={setOrgPlanAction.bind(null, o.id, p.id)} confirmText={`Move to ${p.name}?`}>{p.name}</ActionButton>
              ))}
            </div>
          </div>
        </div>
        <div className="card overflow-hidden xl:col-span-2">
          <div className="card-header"><h2 className="card-title">{tr("Users")}</h2></div>
          <table className="table">
            <tbody>
              {users.map((u) => (
                <tr key={u.id}>
                  <td><p className="font-medium">{u.name}</p><p className="text-xs text-slate-500">{u.email}</p></td>
                  <td><Badge tone="violet">{tr(ROLE_LABEL[u.role])}</Badge></td>
                  <td><Badge tone={u.status === "active" ? "green" : "red"}>{u.status}</Badge></td>
                  <td className="text-xs text-slate-500">{tr("MFA {0} · {1}", u.mfaEnabled ? "on" : tr("off"), tr.message(timeAgo(u.lastLoginAt)))}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      <div className="card mt-6 overflow-hidden">
        <div className="card-header"><h2 className="card-title">{tr("Recent certificates")}</h2><Link href={`/admin/certificates?org=${o.id}`} className="text-sm font-medium text-brand-600">{tr("View all →")}</Link></div>
        <table className="table">
          <tbody>
            {certs.map((c) => (
              <tr key={c.id}>
                <td className="mono text-xs">{c.certificateNumber}</td>
                <td>{c.recipientName}</td>
                <td className="text-sm text-slate-500">{c.title}</td>
                <td><StatusBadge status={effectiveStatus(c)} /></td>
                <td className="text-xs">{formatDate(c.issuedAt)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <DeleteOrganization orgId={o.id} name={o.name} counts={{ certificates: db.certificates.filter((c) => c.organizationId === o.id).length, recipients: db.recipients.filter((r) => r.organizationId === o.id).length, users: users.length }} />
      <EnterpriseContractCard
        orgId={o.id}
        contract={contract}
        plans={db.plans.filter((p) => isBuiltinPlan(p.id) && p.status === "active").map((p) => ({ id: p.id, name: p.name }))}
        limits={{
          certificateLimit: o.customCertificateLimit ?? null,
          staffLimit: o.customStaffLimit ?? null,
          aiCreditsMonthly: o.customAiCreditsMonthly ?? null,
        }}
      />
      {reports.length > 0 && <p className="mt-4 text-sm text-red-700">{tr("{0} fraud report(s) reference this organization's certificates. {1}", reports.length, <Link href="/admin/fraud" className="underline">{tr("Review")}</Link>)}</p>}
    </div>
  );
}
