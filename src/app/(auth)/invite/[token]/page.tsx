import { getTr } from "@/lib/i18n/server";
import { Alert } from "@/components/ui";
import { getDb } from "@/lib/db/store";
import { findValidToken } from "@/lib/auth/tokens";
import { InviteForm } from "../../forms";
import { currentLegalDocument } from "@/lib/services/legal";

export async function generateMetadata() {
  return { title: (await getTr())("Accept invitation") };
}

export default async function InvitePage({ params }: { params: Promise<{ token: string }> }) {
  const tr = await getTr();
  const { token } = await params;
  const db = await getDb();
  const t = findValidToken(db, token, "invite");
  const user = t ? db.users.find((u) => u.id === t.userId) : null;
  const terms = user ? await currentLegalDocument("terms") : null;
  const org = user?.organizationId ? db.organizations.find((o) => o.id === user.organizationId) : null;
  return (
    <div>
      <h1 className="text-2xl font-semibold tracking-tight">{tr("Join {0}", org?.name ?? tr("your team"))}</h1>
      {user && <p className="mt-1 text-sm text-slate-500">{tr("Activate the account for {0}.", user.email)}</p>}
      <div className="mt-6">
        {user ? (
          <InviteForm token={token} name={user.name} terms={terms ? { id: terms.id, version: terms.version } : null} />
        ) : (
          <Alert tone="red" title={tr("Invitation unavailable")}>
            {tr("This invitation link is invalid, expired or already used.")}
          </Alert>
        )}
      </div>
    </div>
  );
}
