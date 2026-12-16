import type { Database, Recipient, RecipientGroup } from "@/lib/types";
import { groupWouldCycle } from "./groups";

export interface RecipientInput {
  name: string;
  email: string | null;
  phone: string | null;
  externalId: string | null;
  department: string | null;
  program: string | null;
}

export function publicRecipient(recipient: Recipient) {
  return {
    id: recipient.id,
    name: recipient.name,
    email: recipient.email,
    phone: recipient.phone,
    externalId: recipient.externalId,
    department: recipient.department,
    program: recipient.program,
    createdAt: recipient.createdAt,
    updatedAt: recipient.updatedAt,
  };
}

export function publicGroup(group: RecipientGroup) {
  return {
    id: group.id,
    name: group.name,
    description: group.description,
    recipientIds: group.recipientIds,
    childGroupIds: group.childGroupIds ?? [],
    createdAt: group.createdAt,
    updatedAt: group.updatedAt,
  };
}

function ownedRecipient(db: Database, orgId: string, id: string) {
  return db.recipients.find((recipient) => recipient.id === id && recipient.organizationId === orgId);
}

export function saveRecipientRecord(db: Database, orgId: string, input: RecipientInput, id: string, newId: string) {
  if (input.email && db.recipients.some((recipient) => recipient.organizationId === orgId && recipient.email === input.email && recipient.id !== id)) {
    throw new Error("A recipient with this email already exists.");
  }
  const now = new Date().toISOString();
  if (id) {
    const recipient = ownedRecipient(db, orgId, id);
    if (!recipient) throw new Error("Recipient not found");
    Object.assign(recipient, input, { updatedAt: now });
    return recipient;
  }
  const recipient: Recipient = { id: newId, organizationId: orgId, ...input, createdAt: now, updatedAt: now };
  db.recipients.push(recipient);
  return recipient;
}

export function deleteRecipients(db: Database, orgId: string, ids: string[]) {
  const remove = new Set(ids.filter((id) => ownedRecipient(db, orgId, id)));
  if (!remove.size) throw new Error("Recipient not found");
  db.recipients = db.recipients.filter((recipient) => !remove.has(recipient.id));
  for (const group of db.recipientGroups ?? []) {
    if (group.organizationId !== orgId) continue;
    group.recipientIds = group.recipientIds.filter((id) => !remove.has(id));
  }
  return remove.size;
}

export function mergeRecipients(db: Database, orgId: string, primaryId: string, duplicateIds: string[]) {
  const primary = ownedRecipient(db, orgId, primaryId);
  if (!primary) throw new Error("Choose the recipient that should be kept.");
  const dupes = [...new Set(duplicateIds.filter((id) => id && id !== primaryId))];
  if (!dupes.length) throw new Error("Select at least one duplicate to merge.");
  for (const id of dupes) {
    const duplicate = ownedRecipient(db, orgId, id);
    if (!duplicate) throw new Error("One of the selected people is not in this directory.");
    for (const certificate of db.certificates) {
      if (certificate.organizationId === orgId && certificate.recipientId === id) certificate.recipientId = primaryId;
    }
    for (const group of db.recipientGroups ?? []) {
      if (group.organizationId !== orgId) continue;
      if (!group.recipientIds.includes(id)) continue;
      group.recipientIds = [...new Set(group.recipientIds.map((memberId) => (memberId === id ? primaryId : memberId)))];
    }
    primary.email ??= duplicate.email;
    primary.phone ??= duplicate.phone;
    primary.externalId ??= duplicate.externalId;
    primary.department ??= duplicate.department;
    primary.program ??= duplicate.program;
  }
  db.recipients = db.recipients.filter((recipient) => !dupes.includes(recipient.id));
  primary.updatedAt = new Date().toISOString();
  return { primary, merged: dupes.length };
}

export function bulkEditRecipients(db: Database, orgId: string, ids: string[], patch: { department?: string | null; program?: string | null }) {
  const now = new Date().toISOString();
  let updated = 0;
  for (const id of ids) {
    const recipient = ownedRecipient(db, orgId, id);
    if (!recipient) continue;
    if (patch.department !== undefined) recipient.department = patch.department;
    if (patch.program !== undefined) recipient.program = patch.program;
    recipient.updatedAt = now;
    updated++;
  }
  if (!updated) throw new Error("Select at least one recipient.");
  return updated;
}

export function saveGroupRecord(
  db: Database,
  orgId: string,
  input: { name: string; description: string; recipientIds: string[]; childGroupIds: string[] },
  id: string,
  newId: string,
) {
  const knownPeople = new Set(db.recipients.filter((recipient) => recipient.organizationId === orgId).map((recipient) => recipient.id));
  const recipientIds = [...new Set(input.recipientIds.filter((memberId) => knownPeople.has(memberId)))];
  const knownGroups = new Set((db.recipientGroups ?? []).filter((group) => group.organizationId === orgId && group.id !== id).map((group) => group.id));
  const childGroupIds = [...new Set(input.childGroupIds.filter((childId) => knownGroups.has(childId)))];
  if (groupWouldCycle(db.recipientGroups ?? [], id, childGroupIds)) throw new Error("A group cannot contain itself, even through other groups.");
  const nameTaken = (db.recipientGroups ?? []).some(
    (group) => group.organizationId === orgId && group.id !== id && group.name.toLowerCase() === input.name.toLowerCase(),
  );
  if (nameTaken) throw new Error("A group with this name already exists.");
  const now = new Date().toISOString();
  if (id) {
    const group = (db.recipientGroups ?? []).find((item) => item.id === id && item.organizationId === orgId);
    if (!group) throw new Error("Group not found");
    group.name = input.name;
    group.description = input.description;
    group.recipientIds = recipientIds;
    group.childGroupIds = childGroupIds;
    group.updatedAt = now;
    return group;
  }
  const group: RecipientGroup = {
    id: newId, organizationId: orgId, name: input.name, description: input.description, recipientIds, childGroupIds, createdAt: now, updatedAt: now,
  };
  db.recipientGroups.push(group);
  return group;
}
