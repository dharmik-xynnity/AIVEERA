import { NextResponse } from "next/server";
import { getRecipientSession } from "@/lib/auth/session";
import { getDb, mutate } from "@/lib/db/store";
import { buildRecipientExport, certificatesForEmails } from "@/lib/recipient-portal/core";
import { getClientInfo, rateLimit } from "@/lib/security";
import { recordAudit } from "@/lib/services/audit";
import { hiddenCertificateIds, listRecipientEmails } from "@/lib/services/recipient-accounts";

/** GET /me/export: the signed-in recipient's data as JSON (GDPR access and portability). Recorded in the audit log. */
export async function GET() {
  const session = await getRecipientSession();
  if (!session) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const { account } = session;
  if (!(await rateLimit(`recipient-export:${account.id}`, 5, 3600_000)).allowed) return NextResponse.json({ error: "rate_limited" }, { status: 429 });
  const emails = await listRecipientEmails(account.id);
  const certificates = certificatesForEmails(await getDb(), emails.map((e) => e.email), await hiddenCertificateIds(account.id));
  const data = buildRecipientExport(account, emails, certificates);
  const client = await getClientInfo();
  await mutate((d) =>
    recordAudit(d, { user: null, organizationId: null, client }, {
      action: "recipient.data_exported", entityType: "recipient_account", entityId: account.id, metadata: { certificates: certificates.length },
    }),
  );
  return new NextResponse(JSON.stringify(data, null, 2), {
    headers: {
      "content-type": "application/json; charset=utf-8",
      "content-disposition": `attachment; filename="my-certificates-${new Date().toISOString().slice(0, 10)}.json"`,
      "cache-control": "private, no-store",
    },
  });
}
