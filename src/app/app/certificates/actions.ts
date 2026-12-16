"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { assertOrgPermission } from "@/lib/auth/session";
import { getDb } from "@/lib/db/store";
import { actorContext } from "@/lib/services/audit";
import { startBulkJob } from "@/lib/services/bulk";
import { scheduleCertificate, startScheduledBulkJob } from "@/lib/services/scheduled-issuance";
import {
  certificateInputSchema, createCertificate, deleteDraft, issueDraft, replaceCertificate, resendCertificate,
  revokeCertificate, ServiceError, updateDraft,
} from "@/lib/services/certificates";
import { hasFeature, issuanceBlockReason } from "@/lib/services/plans";
import { audienceRecipientIds } from "@/lib/services/groups";
import type { ActionState } from "@/components/ui/client";
import type { Database } from "@/lib/types";

function parseForm(form: FormData) {
  const keys = form.getAll("meta_key").map(String);
  const values = form.getAll("meta_value").map(String);
  const metadata: Record<string, string> = {};
  keys.forEach((k, i) => {
    if (k.trim() && values[i]?.trim()) metadata[k.trim().slice(0, 60)] = values[i].trim();
  });
  const get = (k: string) => {
    const v = form.get(k);
    return v === null ? undefined : String(v);
  };
  return certificateInputSchema.safeParse({
    templateId: get("templateId"),
    recipientName: get("recipientName"),
    recipientEmail: get("recipientEmail"),
    recipientExternalId: get("recipientExternalId"),
    title: get("title"),
    description: get("description"),
    type: get("type"),
    courseName: get("courseName"),
    courseDuration: get("courseDuration"),
    grade: get("grade"),
    credentialLevel: get("credentialLevel"),
    issuerName: get("issuerName"),
    issuerDesignation: get("issuerDesignation") ?? "",
    issuedAt: get("issuedAt"),
    expiresAt: form.get("noExpiry") ? null : get("expiresAt"),
    metadata,
  });
}

function errMsg(e: unknown) {
  return e instanceof ServiceError || e instanceof Error ? e.message : "Something went wrong";
}

function audiencePeople(db: Database, orgId: string, groupIds: string[], recipientIds: string[], excludedIds: string[]) {
  const groups = (db.recipientGroups ?? []).filter((group) => group.organizationId === orgId);
  const ids = new Set(audienceRecipientIds(groups, groupIds, recipientIds, excludedIds));
  return db.recipients.filter((recipient) => recipient.organizationId === orgId && ids.has(recipient.id));
}

export async function saveCertificateAction(_: ActionState, form: FormData): Promise<ActionState> {
  const mode = String(form.get("mode") ?? "draft");
  const certId = String(form.get("certId") ?? "");
  const replaceOf = String(form.get("replaceOf") ?? "");
  const sendEmail = form.get("sendEmail") === "on";
  const scheduledFor = String(form.get("scheduledFor") ?? "").trim();
  const scheduleTimezone = String(form.get("scheduleTimezone") ?? "UTC").trim() || "UTC";
  const groupIds = form.getAll("groupId").map(String).filter(Boolean);
  const pickedIds = form.getAll("recipientId").map(String).filter(Boolean);
  const excludedIds = form.getAll("excludeId").map(String).filter(Boolean);
  const many = !replaceOf && !certId && (groupIds.length > 0 || pickedIds.length > 0);
  if (many) {
    const s = await assertOrgPermission(mode === "issue" || mode === "schedule" ? "certificates.issue" : "certificates.create");
    const db = await getDb();
    const people = audiencePeople(db, s.org.id, groupIds, pickedIds, excludedIds);
    const typedName = String(form.get("recipientName") ?? "").trim();
    const typedEmail = String(form.get("recipientEmail") ?? "").trim().toLowerCase();
    const typedExternalId = String(form.get("recipientExternalId") ?? "").trim();
    const extras = [...people];
    if (typedName.length >= 2 && !people.some((p) => p.name.toLowerCase() === typedName.toLowerCase() || (typedEmail && p.email === typedEmail))) {
      extras.push({
        id: "", organizationId: s.org.id, name: typedName, email: typedEmail || null, phone: null,
        externalId: typedExternalId || null, department: null, program: null, createdAt: "", updatedAt: "",
      });
    }
    if (extras.length === 0) return { error: "Select at least one person or a group that has members." };
    const sample = parseForm(form);
    const shared = sample.success ? sample.data : null;
    if (!shared) {
      const fe: Record<string, string> = {};
      for (const issue of sample.error!.issues) {
        const key = String(issue.path[0]);
        if (key !== "recipientName") fe[key] ??= issue.message;
      }
      if (Object.keys(fe).length) return { error: "Please correct the highlighted fields.", fieldErrors: fe };
    }
    const rows = extras.map((person, index) => {
      const input = {
        ...(shared ?? {
          templateId: String(form.get("templateId") ?? ""),
          title: String(form.get("title") ?? ""),
          description: String(form.get("description") ?? ""),
          type: String(form.get("type") ?? ""),
          courseName: String(form.get("courseName") ?? "") || null,
          courseDuration: String(form.get("courseDuration") ?? "") || null,
          grade: String(form.get("grade") ?? "") || null,
          credentialLevel: String(form.get("credentialLevel") ?? "") || null,
          issuerName: String(form.get("issuerName") ?? ""),
          issuerDesignation: String(form.get("issuerDesignation") ?? ""),
          issuedAt: String(form.get("issuedAt") ?? ""),
          expiresAt: form.get("noExpiry") ? null : String(form.get("expiresAt") ?? ""),
          metadata: {},
        }),
        recipientName: person.name,
        recipientEmail: person.email,
        recipientExternalId: person.externalId,
      };
      const parsedRow = certificateInputSchema.safeParse(input);
      return {
        row: index + 1,
        input,
        valid: parsedRow.success,
        errors: parsedRow.success ? [] : parsedRow.error.issues.map((issue) => issue.message),
        duplicate: null as string | null,
        data: parsedRow.success ? parsedRow.data : null,
      };
    });
    const invalid = rows.find((row) => !row.valid);
    if (invalid) return { error: invalid.errors[0] ?? "Check the certificate details." };
    if (mode === "issue") {
      const block = issuanceBlockReason(db, s.org, rows.length);
      if (block) return { error: block };
    }
    const ctx = await actorContext(s.user);
    const send = sendEmail && hasFeature(db, s.org, "email_delivery");
    if (mode === "schedule") {
      let targetUrl: string;
      try {
        if (rows.length === 1) {
          const id = (await scheduleCertificate(ctx, s.org.id, rows[0].data!, { scheduledFor, timeZone: scheduleTimezone, sendEmail: send })).id;
          targetUrl = `/app/certificates/${id}?saved=schedule`;
        } else {
          const job = await startScheduledBulkJob(ctx, s.org.id, String(form.get("templateId") ?? ""), rows, {
            scheduledFor,
            timeZone: scheduleTimezone,
            sendEmail: send,
          });
          targetUrl = `/app/bulk/${job.id}`;
        }
      } catch (e) {
        return { error: errMsg(e) };
      }
      revalidatePath("/app/certificates");
      revalidatePath("/app/scheduled");
      redirect(targetUrl);
    }
    if (rows.length === 1) {
      const id = (await createCertificate(ctx, s.org.id, rows[0].data!, { issue: mode === "issue", sendEmail: send })).id;
      revalidatePath("/app/certificates");
      redirect(`/app/certificates/${id}?saved=${mode}`);
    }
    const job = await startBulkJob(ctx, s.org.id, String(form.get("templateId") ?? ""), rows as Parameters<typeof startBulkJob>[3], {
      issue: mode === "issue",
      sendEmail: send,
      skipDuplicates: true,
    });
    revalidatePath("/app/certificates");
    redirect(`/app/bulk/${job.id}`);
  }
  const parsed = parseForm(form);
  if (!parsed.success) {
    const fe: Record<string, string> = {};
    for (const i of parsed.error.issues) fe[String(i.path[0])] ??= i.message;
    return { error: "Please correct the highlighted fields.", fieldErrors: fe };
  }
  let id: string;
  try {
    if (replaceOf) {
      const s = await assertOrgPermission("certificates.revoke");
      const ctx = await actorContext(s.user);
      id = (await replaceCertificate(ctx, s.org.id, replaceOf, parsed.data, sendEmail)).id;
    } else if (certId) {
      const s = await assertOrgPermission("certificates.edit_draft");
      const ctx = await actorContext(s.user);
      await updateDraft(ctx, s.org.id, certId, parsed.data);
      if (mode === "issue") {
        await assertOrgPermission("certificates.issue");
        await issueDraft(ctx, s.org.id, certId, sendEmail);
      }
      id = certId;
    } else if (mode === "schedule") {
      const s = await assertOrgPermission("certificates.issue");
      const ctx = await actorContext(s.user);
      id = (await scheduleCertificate(ctx, s.org.id, parsed.data, { scheduledFor, timeZone: scheduleTimezone, sendEmail })).id;
    } else {
      const s = await assertOrgPermission(mode === "issue" ? "certificates.issue" : "certificates.create");
      const ctx = await actorContext(s.user);
      id = (await createCertificate(ctx, s.org.id, parsed.data, { issue: mode === "issue", sendEmail })).id;
    }
  } catch (e) {
    return { error: errMsg(e) };
  }
  revalidatePath("/app/certificates");
  redirect(`/app/certificates/${id}?saved=${mode}`);
}

export async function issueDraftAction(certId: string, sendEmail: boolean): Promise<ActionState> {
  let issued;
  try {
    const s = await assertOrgPermission("certificates.issue");
    issued = await issueDraft(await actorContext(s.user), s.org.id, certId, sendEmail);
  } catch (e) {
    return { error: errMsg(e) };
  }
  revalidatePath(`/app/certificates/${certId}`);
  revalidatePath("/app/approvals");
  revalidatePath("/app/signatures");
  if (issued.status === "pending_signatures") return { ok: true, message: "Sent for signing. It is issued once every signatory has signed." };
  return { ok: true, message: issued.status === "pending_approval" ? "Sent for approval. It is issued once someone approves it." : "Certificate issued and sealed." };
}

export async function revokeAction(_: ActionState, form: FormData): Promise<ActionState> {
  const certId = String(form.get("certId") ?? "");
  const reason = String(form.get("reason") ?? "").trim();
  if (reason.length < 5) return { error: "Please provide a reason (at least 5 characters)." };
  if (form.get("confirm") !== "on") return { error: "Please confirm that you understand revocation is permanent." };
  try {
    const s = await assertOrgPermission("certificates.revoke");
    await revokeCertificate(await actorContext(s.user), s.org.id, certId, reason.slice(0, 500), form.get("publicReason") === "on", form.get("notify") === "on");
  } catch (e) {
    return { error: errMsg(e) };
  }
  revalidatePath("/app/certificates");
  revalidatePath(`/app/certificates/${certId}`);
  return { ok: true, message: "Certificate revoked. Public verification now reflects the revoked status." };
}

export async function resendAction(certId: string): Promise<ActionState> {
  try {
    const s = await assertOrgPermission("certificates.view");
    await resendCertificate(await actorContext(s.user), s.org.id, certId);
  } catch (e) {
    return { error: errMsg(e) };
  }
  revalidatePath(`/app/certificates/${certId}`);
  return { ok: true, message: "Certificate email sent to the recipient." };
}

export async function deleteDraftAction(certId: string): Promise<ActionState> {
  try {
    const s = await assertOrgPermission("certificates.edit_draft");
    await deleteDraft(await actorContext(s.user), s.org.id, certId);
  } catch (e) {
    return { error: errMsg(e) };
  }
  revalidatePath("/app/certificates");
  redirect("/app/certificates?deleted=1");
}
