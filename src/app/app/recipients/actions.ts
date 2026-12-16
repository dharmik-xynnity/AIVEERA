"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { assertOrgPermission } from "@/lib/auth/session";
import { mutate } from "@/lib/db/store";
import { newId } from "@/lib/crypto";
import { actorContext, recordAudit } from "@/lib/services/audit";
import { recipientSnapshot } from "@/lib/audit-snapshots";
import { saveGroupRecord, saveRecipientRecord, deleteRecipients, mergeRecipients, bulkEditRecipients } from "@/lib/services/directory";
import type { ActionState } from "@/components/ui/client";

const schema = z.object({
  name: z.string().trim().min(2, "Name is required").max(120),
  email: z.string().trim().toLowerCase().email("Invalid email").or(z.literal("")).transform((v) => v || null),
  phone: z.string().trim().max(40).transform((v) => v || null),
  externalId: z.string().trim().max(60).transform((v) => v || null),
  department: z.string().trim().max(80).transform((v) => v || null),
  program: z.string().trim().max(120).transform((v) => v || null),
});

export async function saveRecipientAction(_: ActionState, form: FormData): Promise<ActionState> {
  let s;
  try {
    s = await assertOrgPermission("recipients.manage");
  } catch (e) {
    return { error: (e as Error).message };
  }
  const id = String(form.get("id") ?? "");
  const parsed = schema.safeParse({
    name: form.get("name") ?? "", email: form.get("email") ?? "", phone: form.get("phone") ?? "",
    externalId: form.get("externalId") ?? "", department: form.get("department") ?? "", program: form.get("program") ?? "",
  });
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  const ctx = await actorContext(s.user);
  try {
    await mutate((d) => {
      const v = parsed.data;
      const before = id ? d.recipients.find((recipient) => recipient.id === id && recipient.organizationId === s.org.id) : undefined;
      const previous = before ? recipientSnapshot(before) : undefined;
      const recipient = saveRecipientRecord(d, s.org.id, v, id, newId("rcp"));
      recordAudit(d, ctx, {
        action: id ? "recipient.updated" : "recipient.created",
        entityType: "recipient",
        entityId: recipient.id,
        previousValue: previous,
        newValue: recipientSnapshot(recipient),
      });
    });
  } catch (e) {
    return { error: (e as Error).message };
  }
  revalidatePath("/app/recipients");
  return { ok: true, message: id ? "Recipient updated." : "Recipient added." };
}

const groupSchema = z.object({
  name: z.string().trim().min(2, "Group name is required").max(80),
  description: z.string().trim().max(300).default(""),
});

export async function saveRecipientGroupAction(_: ActionState, form: FormData): Promise<ActionState> {
  let s;
  try {
    s = await assertOrgPermission("recipients.manage");
  } catch (e) {
    return { error: (e as Error).message };
  }
  const id = String(form.get("id") ?? "");
  const parsed = groupSchema.safeParse({ name: form.get("name") ?? "", description: form.get("description") ?? "" });
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  const memberIds = [...new Set(form.getAll("memberId").map(String).filter(Boolean))];
  const childGroupIds = [...new Set(form.getAll("childGroupId").map(String).filter(Boolean))];
  const ctx = await actorContext(s.user);
  try {
    await mutate((d) => {
      const group = saveGroupRecord(d, s.org.id, { name: parsed.data.name, description: parsed.data.description, recipientIds: memberIds, childGroupIds }, id, newId("grp"));
      recordAudit(d, ctx, {
        action: id ? "recipient_group.updated" : "recipient_group.created",
        entityType: "recipient_group",
        entityId: group.id,
        newValue: { name: group.name, members: group.recipientIds.length, groups: group.childGroupIds.length },
      });
    });
  } catch (e) {
    return { error: (e as Error).message };
  }
  revalidatePath("/app/recipients");
  return { ok: true, message: id ? "Group updated." : "Group created." };
}

export async function deleteRecipientGroupAction(form: FormData): Promise<void> {
  const s = await assertOrgPermission("recipients.manage");
  const id = String(form.get("id") ?? "");
  const ctx = await actorContext(s.user);
  await mutate((d) => {
    const index = d.recipientGroups.findIndex((g) => g.id === id && g.organizationId === s.org.id);
    if (index < 0) return;
    const [group] = d.recipientGroups.splice(index, 1);
    for (const other of d.recipientGroups) other.childGroupIds = (other.childGroupIds ?? []).filter((childId) => childId !== id);
    recordAudit(d, ctx, { action: "recipient_group.deleted", entityType: "recipient_group", entityId: id, previousValue: { name: group.name, members: group.recipientIds.length } });
  });
  revalidatePath("/app/recipients");
}

function parseCsv(text: string) {
  return text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean).map((line) => {
    const cells: string[] = [];
    let current = "";
    let quoted = false;
    for (const char of line) {
      if (char === "\"") {
        quoted = !quoted;
        continue;
      }
      if (char === "," && !quoted) {
        cells.push(current.trim());
        current = "";
        continue;
      }
      current += char;
    }
    cells.push(current.trim());
    return cells;
  });
}

export async function importRecipientGroupAction(_: ActionState, form: FormData): Promise<ActionState> {
  let s;
  try {
    s = await assertOrgPermission("recipients.manage");
  } catch (e) {
    return { error: (e as Error).message };
  }
  const name = String(form.get("name") ?? "").trim();
  if (name.length < 2) return { error: "Name the group you are importing." };
  const rows = parseCsv(String(form.get("csv") ?? ""));
  const start = rows[0] && /name/i.test(rows[0][0] ?? "") ? 1 : 0;
  const people = rows.slice(start).map((cells) => ({
    name: cells[0] ?? "",
    email: (cells[1] ?? "").trim().toLowerCase(),
    department: cells[2] ?? "",
    program: cells[3] ?? "",
  })).filter((person) => person.name.length >= 2);
  if (!people.length) return { error: "Add at least one row with a name. Columns are name, email, department, program." };
  const ctx = await actorContext(s.user);
  try {
    await mutate((d) => {
      const memberIds: string[] = [];
      for (const person of people) {
        const email = person.email && z.string().email().safeParse(person.email).success ? person.email : null;
        const existing = email ? d.recipients.find((recipient) => recipient.organizationId === s.org.id && recipient.email === email) : undefined;
        if (existing) {
          memberIds.push(existing.id);
          continue;
        }
        const recipient = saveRecipientRecord(d, s.org.id, {
          name: person.name.slice(0, 120),
          email,
          phone: null,
          externalId: null,
          department: person.department.slice(0, 80) || null,
          program: person.program.slice(0, 120) || null,
        }, "", newId("rcp"));
        memberIds.push(recipient.id);
      }
      const existingGroup = d.recipientGroups.find((group) => group.organizationId === s.org.id && group.name.toLowerCase() === name.toLowerCase());
      const group = saveGroupRecord(d, s.org.id, {
        name: name.slice(0, 80),
        description: String(form.get("description") ?? "").slice(0, 300),
        recipientIds: [...new Set([...(existingGroup?.recipientIds ?? []), ...memberIds])],
        childGroupIds: existingGroup?.childGroupIds ?? [],
      }, existingGroup?.id ?? "", existingGroup?.id ?? newId("grp"));
      recordAudit(d, ctx, { action: "recipient_group.imported", entityType: "recipient_group", entityId: group.id, newValue: { name: group.name, members: group.recipientIds.length, imported: people.length } });
    });
  } catch (e) {
    return { error: (e as Error).message };
  }
  revalidatePath("/app/recipients");
  return { ok: true, message: `Imported ${people.length} ${people.length === 1 ? "person" : "people"} into ${name}.` };
}

export async function deleteRecipientsAction(_: ActionState, form: FormData): Promise<ActionState> {
  let s;
  try {
    s = await assertOrgPermission("recipients.manage");
  } catch (e) {
    return { error: (e as Error).message };
  }
  const ids = form.getAll("recipientId").map(String).filter(Boolean);
  if (!ids.length) return { error: "Select at least one recipient." };
  const ctx = await actorContext(s.user);
  try {
    await mutate((d) => {
      const removed = deleteRecipients(d, s.org.id, ids);
      recordAudit(d, ctx, { action: "recipient.deleted", entityType: "recipient", entityId: ids[0], newValue: { count: removed } });
    });
  } catch (e) {
    return { error: (e as Error).message };
  }
  revalidatePath("/app/recipients");
  return { ok: true, message: ids.length === 1 ? "Recipient removed. Issued certificates stay on record." : `${ids.length} recipients removed. Issued certificates stay on record.` };
}

export async function mergeRecipientsAction(_: ActionState, form: FormData): Promise<ActionState> {
  let s;
  try {
    s = await assertOrgPermission("recipients.manage");
  } catch (e) {
    return { error: (e as Error).message };
  }
  const primaryId = String(form.get("primaryId") ?? "");
  const duplicateIds = form.getAll("duplicateId").map(String).filter(Boolean);
  const ctx = await actorContext(s.user);
  try {
    await mutate((d) => {
      const result = mergeRecipients(d, s.org.id, primaryId, duplicateIds);
      recordAudit(d, ctx, { action: "recipient.merged", entityType: "recipient", entityId: result.primary.id, newValue: { name: result.primary.name, merged: result.merged } });
    });
  } catch (e) {
    return { error: (e as Error).message };
  }
  revalidatePath("/app/recipients");
  return { ok: true, message: "Duplicates were merged into the person you kept." };
}

export async function bulkEditRecipientsAction(_: ActionState, form: FormData): Promise<ActionState> {
  let s;
  try {
    s = await assertOrgPermission("recipients.manage");
  } catch (e) {
    return { error: (e as Error).message };
  }
  const ids = form.getAll("recipientId").map(String).filter(Boolean);
  const department = String(form.get("department") ?? "").trim();
  const program = String(form.get("program") ?? "").trim();
  if (!department && !program) return { error: "Enter a department or a program to apply." };
  const ctx = await actorContext(s.user);
  try {
    await mutate((d) => {
      const updated = bulkEditRecipients(d, s.org.id, ids, {
        department: department ? department.slice(0, 80) : undefined,
        program: program ? program.slice(0, 120) : undefined,
      });
      recordAudit(d, ctx, { action: "recipient.bulk_updated", entityType: "recipient", entityId: ids[0] ?? null, newValue: { count: updated, department: department || null, program: program || null } });
    });
  } catch (e) {
    return { error: (e as Error).message };
  }
  revalidatePath("/app/recipients");
  return { ok: true, message: "Directory updated." };
}
