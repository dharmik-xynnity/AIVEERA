import { z } from "zod";
import { newId } from "@/lib/crypto";
import { sqlQuery } from "@/lib/db/postgres";
import { mutate } from "@/lib/db/store";
import { queueEmail } from "@/lib/services/mail";
import { appUrl } from "@/lib/utils";

export type EnquiryStatus = "new" | "contacted" | "converted" | "closed";

export interface EnterpriseEnquiry {
  id: string;
  organizationId: string | null;
  userId: string | null;
  name: string;
  workEmail: string;
  organizationName: string;
  expectedCertsPerMonth: number;
  seats: number;
  message: string;
  status: EnquiryStatus;
  createdAt: string;
  updatedAt: string;
}

export interface EnquirySummaryItem {
  id: string;
  organizationName: string;
  workEmail: string;
  createdAt: string;
}

export const enquirySchema = z.object({
  name: z.string().trim().min(2, "Enter your name.").max(120),
  workEmail: z.string().trim().email("Enter a valid work email.").max(160),
  organizationName: z.string().trim().min(2, "Enter your organization name.").max(160),
  expectedCertsPerMonth: z.coerce.number().int().min(0).max(10_000_000).default(0),
  seats: z.coerce.number().int().min(1, "Enter at least 1 seat.").max(100_000).default(1),
  message: z.string().trim().max(2000).default(""),
});

function isMissingTable(error: unknown) {
  return (error as { code?: string } | null)?.code === "42P01";
}

function toEnquiry(r: Record<string, unknown>): EnterpriseEnquiry {
  return {
    id: String(r.id),
    organizationId: r.organization_id ? String(r.organization_id) : null,
    userId: r.user_id ? String(r.user_id) : null,
    name: String(r.name),
    workEmail: String(r.work_email),
    organizationName: String(r.organization_name),
    expectedCertsPerMonth: Number(r.expected_certs_per_month ?? 0),
    seats: Number(r.seats ?? 0),
    message: String(r.message ?? ""),
    status: r.status as EnquiryStatus,
    createdAt: new Date(String(r.created_at)).toISOString(),
    updatedAt: new Date(String(r.updated_at)).toISOString(),
  };
}

export async function listEnquiries(): Promise<EnterpriseEnquiry[]> {
  try {
    const res = await sqlQuery("SELECT * FROM enterprise_enquiries WHERE deleted_at IS NULL ORDER BY created_at DESC LIMIT 200");
    return res.rows.map(toEnquiry);
  } catch (error) {
    if (isMissingTable(error)) return [];
    throw error;
  }
}

export async function countNewEnquiries(): Promise<number> {
  try {
    const res = await sqlQuery("SELECT count(*)::int AS total FROM enterprise_enquiries WHERE status = 'new' AND deleted_at IS NULL");
    return Number(res.rows[0]?.total ?? 0);
  } catch (error) {
    if (isMissingTable(error)) return 0;
    throw error;
  }
}

export async function listNewEnquiriesSummary(limit = 20): Promise<EnquirySummaryItem[]> {
  try {
    const res = await sqlQuery(
      "SELECT id, organization_name, work_email, created_at FROM enterprise_enquiries WHERE status = 'new' AND deleted_at IS NULL ORDER BY created_at DESC LIMIT $1",
      [limit],
    );
    return res.rows.map((r) => ({
      id: String(r.id),
      organizationName: String(r.organization_name),
      workEmail: String(r.work_email),
      createdAt: new Date(String(r.created_at)).toISOString(),
    }));
  } catch (error) {
    if (isMissingTable(error)) return [];
    throw error;
  }
}

export async function createEnquiry(
  input: z.infer<typeof enquirySchema>,
  actor: { organizationId?: string | null; userId?: string | null } = {},
): Promise<EnterpriseEnquiry> {
  const id = newId("enq");
  const now = new Date().toISOString();
  await mutate((d) => {
    d.sql.push({
      text: `INSERT INTO enterprise_enquiries (id, organization_id, user_id, name, work_email, organization_name, expected_certs_per_month, seats, message, status, created_at, updated_at)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'new',$10,$10)`,
      params: [
        id,
        actor.organizationId ?? null,
        actor.userId ?? null,
        input.name,
        input.workEmail,
        input.organizationName,
        input.expectedCertsPerMonth,
        input.seats,
        input.message,
        now,
      ],
    });
    const to = d.settings.salesEmail || "sales@aiveera.io";
    queueEmail(d, "enterprise_enquiry", to, {
      name: input.name,
      workEmail: input.workEmail,
      organizationName: input.organizationName,
      expectedCertsPerMonth: String(input.expectedCertsPerMonth),
      seats: String(input.seats),
      message: input.message || "—",
      adminUrl: `${appUrl()}/admin/enquiries`,
    });
  });
  return {
    id,
    organizationId: actor.organizationId ?? null,
    userId: actor.userId ?? null,
    ...input,
    status: "new",
    createdAt: now,
    updatedAt: now,
  };
}

export async function updateEnquiryStatus(id: string, status: EnquiryStatus): Promise<void> {
  await mutate((d) => {
    d.sql.push({
      text: "UPDATE enterprise_enquiries SET status = $2, updated_at = now() WHERE id = $1 AND deleted_at IS NULL",
      params: [id, status],
    });
  });
}
