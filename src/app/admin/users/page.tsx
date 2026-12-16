import { getTr } from "@/lib/i18n/server";
import { KeyRound, LogOut, PauseCircle, PlayCircle, ShieldOff } from "lucide-react";
import { ActionButton } from "@/components/ActionButton";
import { Badge, PageHeader, Pagination } from "@/components/ui";
import { requireSuperAdmin } from "@/lib/auth/session";
import { ROLE_LABEL } from "@/lib/auth/rbac";
import { getDb } from "@/lib/db/store";
import { paginate, timeAgo } from "@/lib/utils";
import { resetUserAction, setUserStatusAction } from "../actions";

export async function generateMetadata() {
  return { title: (await getTr())("Users") };
}

export default async function AdminUsers({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const tr = await getTr();
  const sp = await searchParams;
  const { user: me } = await requireSuperAdmin();
  const db = await getDb();
  const q = (sp.q ?? "").toLowerCase();
  const orgName = new Map(db.organizations.map((o) => [o.id, o.name]));
  const list = db.users
    .filter((u) => !sp.role || u.role === sp.role)
    .filter((u) => !sp.status || u.status === sp.status)
    .filter((u) => !q || `${u.name} ${u.email}`.toLowerCase().includes(q));
  const page = paginate(list, Number(sp.page ?? 1), 25);
  return (
    <div>
      <PageHeader title={tr("Users")} description={tr("All platform accounts. Suspend, reactivate or reset credentials.")} />
      <form className="mb-4 flex flex-wrap gap-2">
        <input name="q" defaultValue={sp.q} className="input max-w-xs" placeholder={tr("Search name or email…")} />
        <select name="role" defaultValue={sp.role ?? ""} className="input max-w-[200px]"><option value="">{tr("All roles")}</option><option value="super_admin">{tr("Super admin")}</option><option value="org_admin">{tr("Org admin")}</option><option value="staff">{tr("Staff")}</option></select>
        <select name="status" defaultValue={sp.status ?? ""} className="input max-w-[160px]"><option value="">{tr("All statuses")}</option><option value="active">{tr("Active")}</option><option value="invited">{tr("Invited")}</option><option value="suspended">{tr("Suspended")}</option></select>
        <button className="btn-secondary">{tr("Filter")}</button>
      </form>
      <div className="card overflow-x-auto">
        <table className="table">
          <thead><tr><th>{tr("User")}</th><th>{tr("Role")}</th><th>{tr("Organization")}</th><th>{tr("Status")}</th><th>{tr("Email")}</th><th>{tr("MFA")}</th><th>{tr("Last sign-in")}</th><th className="text-right">{tr("Actions")}</th></tr></thead>
          <tbody>
            {page.items.map((u) => (
              <tr key={u.id}>
                <td><p className="font-medium text-slate-900">{u.name}</p><p className="text-xs text-slate-500">{u.email}</p></td>
                <td><Badge tone={u.role === "super_admin" ? "red" : u.role === "org_admin" ? "violet" : "blue"}>{tr(ROLE_LABEL[u.role])}</Badge></td>
                <td className="text-sm">{u.organizationId ? orgName.get(u.organizationId) : "—"}</td>
                <td><Badge tone={u.status === "active" ? "green" : u.status === "invited" ? "amber" : "red"}>{u.status}</Badge>{u.lockedUntil && new Date(u.lockedUntil) > new Date() && <Badge tone="amber" className="ml-1">locked</Badge>}</td>
                <td className="text-xs">{u.emailVerified ? tr("Verified") : tr("Unverified")}</td>
                <td className="text-xs">{u.mfaEnabled ? tr("On") : tr("Off")}</td>
                <td className="text-xs text-slate-500">{tr.message(timeAgo(u.lastLoginAt))}</td>
                <td>
                  {u.id !== me.id && (
                    <div className="flex justify-end gap-0.5">
                      {u.status === "suspended"
                        ? <ActionButton className="btn-icon h-7 w-7" title={tr("Reactivate user")} action={setUserStatusAction.bind(null, u.id, "active")}><PlayCircle className="h-4 w-4" /></ActionButton>
                        : <ActionButton className="btn-icon h-7 w-7 hover:bg-red-50 hover:text-red-600" title={tr("Suspend user")} action={setUserStatusAction.bind(null, u.id, "suspended")} confirmText={`Suspend ${u.email}?`}><PauseCircle className="h-4 w-4" /></ActionButton>}
                      <ActionButton className="btn-icon h-7 w-7" title={tr("Send password reset link")} action={resetUserAction.bind(null, u.id, "password")} confirmText="Send a password reset link?"><KeyRound className="h-4 w-4" /></ActionButton>
                      {u.mfaEnabled && <ActionButton className="btn-icon h-7 w-7" title={tr("Reset MFA")} action={resetUserAction.bind(null, u.id, "mfa")} confirmText="Reset MFA for this user?"><ShieldOff className="h-4 w-4" /></ActionButton>}
                      <ActionButton className="btn-icon h-7 w-7" title={tr("Sign out all sessions")} action={resetUserAction.bind(null, u.id, "sessions")}><LogOut className="h-4 w-4" /></ActionButton>
                    </div>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <Pagination page={page.page} pages={page.pages} total={page.total} makeHref={(p) => `?${new URLSearchParams({ ...sp, page: String(p) })}`} />
      </div>
    </div>
  );
}
