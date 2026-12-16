import { getSession } from "@/lib/auth/session";
import { exportLogs } from "@/lib/db/logs";
import { hasPermission } from "@/lib/auth/rbac";
import { getDb, mutate } from "@/lib/db/store";
import { actorContext, recordAudit } from "@/lib/services/audit";
import { exportOrganization } from "@/lib/services/offboarding";
import { slugify } from "@/lib/utils";

/** GET /api/org/export — downloads the signed-in organization's data as JSON (organization admins). */
export const dynamic = "force-dynamic";

export async function GET() {
  const s = await getSession();
  if (!s?.org || s.user.role === "super_admin" || !hasPermission(s.user, "org.manage")) return Response.json({ error: "Not authorized" }, { status: 403 });
  const data = { ...exportOrganization(await getDb(), s.org.id), ...(await exportLogs(s.org.id)) };
  const actor = await actorContext(s.user);
  await mutate((d) => recordAudit(d, actor, { action: "organization.exported", entityType: "organization", entityId: s.org!.id, metadata: { certificates: data.certificates.length, recipients: data.recipients.length } }));
  const name = `${slugify(s.org.name) || "organization"}-export-${new Date().toISOString().slice(0, 10)}.json`;
  return new Response(JSON.stringify(data, null, 2), {
    headers: { "content-type": "application/json; charset=utf-8", "content-disposition": `attachment; filename="${name}"`, "cache-control": "no-store" },
  });
}
