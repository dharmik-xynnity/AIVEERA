import { getTr } from "@/lib/i18n/server";
import { AccountSecurity } from "@/components/AccountSecurity";
import { Alert, PageHeader } from "@/components/ui";
import { getDb } from "@/lib/db/store";
import { requireSuperAdmin } from "@/lib/auth/session";

export async function generateMetadata() {
  return { title: (await getTr())("My account") };
}

export default async function AdminAccount({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const tr = await getTr();
  const sp = await searchParams;
  const { user } = await requireSuperAdmin({ allowWithoutMfa: true });
  const required = !user.mfaEnabled && (await getDb()).settings.requireMfaForPlatformAdmins;
  return (
    <div>
      <PageHeader title={tr("My account")} description={tr("Secure your super administrator account with MFA.")} />
      {required && (
        <Alert tone={sp.mfa === "required" ? "amber" : "blue"} className="mb-6" title={tr("Multi-factor authentication is required")}>
          {tr("Platform policy requires super administrators to use an authenticator app. Set it up below to unlock the admin console.")}
        </Alert>
      )}
      <AccountSecurity user={{ name: user.name, email: user.email, role: "Super Administrator", mfaEnabled: user.mfaEnabled, lastLoginAt: user.lastLoginAt }} />
    </div>
  );
}
