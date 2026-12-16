import { requireOrgSession } from "@/lib/auth/session";
import { getDb } from "@/lib/db/store";
import { hasFeature } from "@/lib/services/plans";
import { listSchedules } from "@/lib/services/scheduled-issuance";
import { ScheduledClient } from "./ScheduledClient";

export const dynamic = "force-dynamic";

export default async function ScheduledPage() {
  const { org } = await requireOrgSession("certificates.issue");
  const db = await getDb();
  const schedules = await listSchedules(org.id);
  const groups = db.recipientGroups.filter((g) => g.organizationId === org.id).map((g) => ({ id: g.id, name: g.name }));
  const templates = db.templates.filter((t) => t.organizationId === org.id).map((t) => ({ id: t.id, name: t.name, type: t.type }));
  const certs = db.certificates
    .filter((c) => c.organizationId === org.id && c.status === "scheduled" && !c.batchId)
    .map((c) => ({
      id: c.id,
      certificateNumber: c.certificateNumber,
      title: c.title,
      recipientName: c.recipientName,
      scheduledFor: c.scheduledFor ?? null,
      scheduleTimezone: c.scheduleTimezone ?? null,
      approved: c.approval?.decision === "approved",
    }));
  const batches = db.jobs
    .filter((j) => j.organizationId === org.id && j.status === "scheduled")
    .map((j) => ({
      id: j.id,
      total: j.total,
      scheduledFor: j.scheduledFor ?? null,
      scheduleTimezone: j.scheduleTimezone ?? null,
    }));

  return (
    <ScheduledClient
      orgName={org.name}
      groups={groups}
      templates={templates}
      schedules={schedules}
      certs={certs}
      batches={batches}
      emailEnabled={hasFeature(db, org, "email_delivery")}
    />
  );
}
