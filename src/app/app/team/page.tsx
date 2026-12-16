import { getTr } from "@/lib/i18n/server";
import { Badge, PageHeader } from "@/components/ui";
import { requireOrgSession } from "@/lib/auth/session";
import { ROLE_LABEL } from "@/lib/auth/rbac";
import { getDb } from "@/lib/db/store";
import { effectiveStaffLimit, getPlan } from "@/lib/services/plans";
import { STAFF_PERMISSIONS } from "@/lib/types";
import { timeAgo } from "@/lib/utils";
import { InviteButton, MemberActions } from "./TeamClient";

export async function generateMetadata() {
  return { title: (await getTr())("Team & roles") };
}

export default async function TeamPage() {
  const tr = await getTr();
  const { user, org } = await requireOrgSession("team.manage");
  const db = await getDb();
  const members = (db.memberships ?? [])
    .filter((membership) => membership.organizationId === org.id)
    .map((membership) => {
      const user = db.users.find((item) => item.id === membership.userId);
      if (!user) return null;
      const activeHere = user.organizationId === org.id;
      return {
        id: user.id,
        name: user.name,
        email: user.email,
        role: activeHere ? user.role : membership.role,
        permissions: activeHere ? user.permissions : membership.permissions,
        status: activeHere ? user.status : membership.status,
        mfaEnabled: user.mfaEnabled,
        lastLoginAt: user.lastLoginAt,
      };
    })
    .filter((member) => member != null);
  const plan = getPlan(db, org);
  const staffLimit = effectiveStaffLimit(db, org);
  const label = (k: string) => tr(STAFF_PERMISSIONS.find((p) => p.key === k)?.label ?? k);
  return (
    <div>
      <PageHeader
        title={tr("Team & roles")}
        description={tr("Role-based access control. {0} of {1} seats used on the {2} plan.", members.length, staffLimit < 0 ? tr("unlimited") : staffLimit, plan.name)}
        actions={<InviteButton />}
      />
      <div className="card overflow-x-auto">
        <table className="table">
          <thead><tr><th>{tr("Member")}</th><th>{tr("Role")}</th><th>{tr("Permissions")}</th><th>{tr("Status")}</th><th>{tr("MFA")}</th><th>{tr("Last sign-in")}</th><th /></tr></thead>
          <tbody>
            {members.map((m) => (
              <tr key={m.id}>
                <td><p className="font-medium text-slate-900">{m.name}</p><p className="text-xs text-slate-500">{m.email}</p></td>
                <td><Badge tone={m.role === "org_admin" ? "violet" : "blue"}>{tr(ROLE_LABEL[m.role])}</Badge></td>
                <td>
                  {m.role === "org_admin" ? (
                    <span className="text-xs text-slate-500">{tr("All permissions")}</span>
                  ) : (
                    <div className="flex items-center gap-1" title={m.permissions.map(label).join("\n")}>
                      {m.permissions.slice(0, 2).map((p) => <Badge key={p} tone="slate">{label(p)}</Badge>)}
                      {m.permissions.length > 2 && <Badge tone="blue">{tr("+{0} more", m.permissions.length - 2)}</Badge>}
                      {!m.permissions.length && <span className="text-xs text-slate-400">{tr("No permissions")}</span>}
                    </div>
                  )}
                </td>
                <td><Badge tone={m.status === "active" ? "green" : m.status === "invited" ? "amber" : "red"}>{m.status}</Badge></td>
                <td>{m.mfaEnabled ? <Badge tone="green">{tr("On")}</Badge> : <Badge tone="slate">{tr("Off")}</Badge>}</td>
                <td className="text-xs text-slate-500">{tr.message(timeAgo(m.lastLoginAt))}</td>
                <td><MemberActions member={{ id: m.id, name: m.name, role: m.role, status: m.status, permissions: m.permissions }} isSelf={m.id === user.id} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
