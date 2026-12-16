"use server";

import { mutate } from "@/lib/db/store";
import { newId } from "@/lib/crypto";
import { getClientInfo, rateLimit } from "@/lib/security";
import { normalizeCertificateNumber } from "@/lib/services/verification";
import { isEmail } from "@/lib/utils";
import type { ActionState } from "@/components/ui/client";

export async function submitFraudReportAction(_: ActionState, form: FormData): Promise<ActionState> {
  if (String(form.get("website") ?? "")) return { ok: true, message: "Thank you." }; // honeypot
  const client = await getClientInfo();
  if (!(await rateLimit(`fraud:${client.ip}`, 3, 10 * 60_000)).allowed) return { error: "Too many reports from your network. Please try later." };
  const number = normalizeCertificateNumber(String(form.get("certificateNumber") ?? ""));
  const details = String(form.get("details") ?? "").trim().slice(0, 2000);
  const email = String(form.get("reporterEmail") ?? "").trim();
  if (number.length < 6) return { error: "Enter the certificate ID." };
  if (details.length < 10) return { error: "Please add a few more details." };
  if (email && !isEmail(email)) return { error: "Invalid email address." };
  await mutate((d) => {
    d.fraudReports.unshift({
      id: newId("frd"), certificateNumber: number, reporterName: String(form.get("reporterName") ?? "").trim().slice(0, 100) || null,
      reporterEmail: email || null, reason: String(form.get("reason") ?? "Other").slice(0, 100), details, status: "open", resolution: null,
      ipAddress: client.ipAnonymized, createdAt: new Date().toISOString(), resolvedAt: null,
    });
  });
  return { ok: true, message: "Thank you — your report has been submitted to the AIVEERA trust & safety team." };
}
