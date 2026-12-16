import { getTr } from "@/lib/i18n/server";
import { AccountSecurity } from "@/components/AccountSecurity";
import { PageHeader } from "@/components/ui";
import { requireOrgSession } from "@/lib/auth/session";
import { ROLE_LABEL } from "@/lib/auth/rbac";

export async function generateMetadata() {
  return { title: (await getTr())("My account") };
}

export default async function AccountPage() {
  const tr = await getTr();
  const { user } = await requireOrgSession();
  return (
    <div>
      <PageHeader title={tr("My account")} description={tr("Profile, password, multi-factor authentication and sessions.")} />
      <AccountSecurity user={{ name: user.name, email: user.email, role: ROLE_LABEL[user.role], mfaEnabled: user.mfaEnabled, lastLoginAt: user.lastLoginAt }} />
    </div>
  );
}
