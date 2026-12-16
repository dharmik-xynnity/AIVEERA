import type { Database, Membership, User } from "@/lib/types";

/** Fill fields added after the first schema so older in-memory copies keep working. */
export function ensureDirectoryShape(db: Database) {
  db.recipientGroups ??= [];
  db.memberships ??= [];
  for (const group of db.recipientGroups) group.childGroupIds ??= [];
  for (const template of db.emailTemplates ?? []) {
    if (template.subjectB === undefined) template.subjectB = null;
    if (template.bodyB === undefined) template.bodyB = null;
  }
  const seen = new Set(db.memberships.map((membership) => `${membership.userId}:${membership.organizationId}`));
  for (const user of db.users) {
    if (!user.organizationId || user.role === "super_admin") continue;
    const key = `${user.id}:${user.organizationId}`;
    if (seen.has(key)) continue;
    db.memberships.push(membershipFromUser(user, user.organizationId));
    seen.add(key);
  }
}

export function membershipFromUser(user: User, organizationId: string): Membership {
  const now = user.updatedAt || user.createdAt;
  return {
    id: `mem_${user.id}_${organizationId}`,
    userId: user.id,
    organizationId,
    role: user.role === "staff" ? "staff" : "org_admin",
    status: user.status,
    permissions: user.role === "staff" ? [...user.permissions] : [],
    createdAt: user.createdAt,
    updatedAt: now,
  };
}

export function findMembership(db: Database, userId: string, organizationId: string) {
  return db.memberships.find((membership) => membership.userId === userId && membership.organizationId === organizationId);
}

/** Keep the active organization and its membership row in agreement. */
export function mirrorActiveMembership(db: Database, user: User) {
  if (!user.organizationId || user.role === "super_admin") return;
  const membership = findMembership(db, user.id, user.organizationId) ?? membershipFromUser(user, user.organizationId);
  if (!db.memberships.includes(membership)) db.memberships.push(membership);
  membership.role = user.role === "staff" ? "staff" : "org_admin";
  membership.status = user.status;
  membership.permissions = user.role === "staff" ? [...user.permissions] : [];
  membership.updatedAt = new Date().toISOString();
}
