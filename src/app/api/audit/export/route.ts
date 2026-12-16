import { NextResponse, type NextRequest } from "next/server";
import { auditLogs } from "@/lib/db/logs";
import { getSession } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/rbac";
import { getDb } from "@/lib/db/store";
import { describeValue, diffAudit } from "@/lib/audit-diff";
import { AUDIT_ACTION_LABELS } from "@/lib/services/audit";
import { auditFiltersFromParams, entityName } from "@/lib/services/audit-query";

/** Rows per export; narrow the date range for more. */
const EXPORT_LIMIT = 50_000;

function cell(v: unknown) {
  const s = v === null || v === undefined ? "" : String(v);
  const safe = /^[=+\-@]/.test(s) ? `'${s}` : s; // CSV injection protection
  return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

/** GET /api/audit/export — audit events (scoped to the caller) with a field-level change summary per row. */
export async function GET(req: NextRequest) {
  const s = await getSession();
  if (!s) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const admin = s.user.role === "super_admin";
  if (!admin && (!s.org || !hasPermission(s.user, "reports.view"))) return NextResponse.json({ error: "forbidden" }, { status: 403 });
  const db = await getDb();
  const logs = await auditLogs(admin ? null : s.org!.id, auditFiltersFromParams(Object.fromEntries(req.nextUrl.searchParams)), { limit: EXPORT_LIMIT });
  const orgName = new Map(db.organizations.map((o) => [o.id, o.name]));
  const header = ["timestamp_utc", "event_id", "action", "event", "actor", "organization", "entity_type", "target", "ip_address", "changed_fields", "changes"];
  const rows = logs.map((l) => {
    const diff = diffAudit(l.previousValue, l.newValue).filter((r) => r.kind !== "unchanged");
    const changes = diff
      .map((r) => `${r.group ? `${r.group} › ` : ""}${r.label}: ${describeValue(r.before).text} → ${describeValue(r.after).text}`)
      .join(" | ");
    return [
      l.createdAt, l.id, l.action, AUDIT_ACTION_LABELS[l.action] ?? l.action, l.userName ?? "System / public",
      l.organizationId ? orgName.get(l.organizationId) ?? l.organizationId : "Platform", l.entityType, entityName(l), l.ipAddress ?? "",
      diff.length, changes,
    ];
  });
  const csv = [header, ...rows].map((r) => r.map(cell).join(",")).join("\n");
  return new NextResponse(csv, {
    headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="audit-log-${new Date().toISOString().slice(0, 10)}.csv"` },
  });
}
