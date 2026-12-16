import type { RecipientGroup } from "@/lib/types";

type GroupNode = Pick<RecipientGroup, "id" | "recipientIds" | "childGroupIds">;

/** People covered by the selected groups, including nested groups, minus anyone explicitly left out. */
export function expandGroupRecipientIds(groups: GroupNode[], groupIds: string[], excluded: string[] = []): string[] {
  const byId = new Map(groups.map((group) => [group.id, group]));
  const seenGroups = new Set<string>();
  const people = new Set<string>();
  const walk = (id: string) => {
    if (seenGroups.has(id)) return;
    seenGroups.add(id);
    const group = byId.get(id);
    if (!group) return;
    for (const recipientId of group.recipientIds) people.add(recipientId);
    for (const childId of group.childGroupIds ?? []) walk(childId);
  };
  for (const id of groupIds) walk(id);
  for (const id of excluded) people.delete(id);
  return [...people];
}

export function audienceRecipientIds(groups: GroupNode[], groupIds: string[], recipientIds: string[], excludedIds: string[]): string[] {
  const ids = new Set(expandGroupRecipientIds(groups, groupIds, excludedIds));
  for (const id of recipientIds) ids.add(id);
  return [...ids];
}

/** True when the proposed child links would loop back to the group being saved. */
export function groupWouldCycle(groups: GroupNode[], groupId: string, childIds: string[]): boolean {
  if (childIds.includes(groupId)) return true;
  const links = new Map(groups.map((group) => [group.id, group.childGroupIds ?? []]));
  if (groupId) links.set(groupId, childIds.filter((id) => id !== groupId));
  const walk = (id: string, stack: Set<string>): boolean => {
    if (stack.has(id)) return true;
    stack.add(id);
    for (const childId of links.get(id) ?? []) {
      if (walk(childId, stack)) return true;
    }
    stack.delete(id);
    return false;
  };
  const start = groupId ? [groupId] : childIds;
  return start.some((id) => walk(id, new Set()));
}
