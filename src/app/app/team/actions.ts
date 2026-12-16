"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { assertOrgPermission, getSession } from "@/lib/auth/session";
import { getDb, mutate } from "@/lib/db/store";
import { newId } from "@/lib/crypto";
import { issueToken } from "@/lib/auth/tokens";
import { actorContext, recordAudit } from "@/lib/services/audit";
import { userAccessSnapshot } from "@/lib/audit-snapshots";
import { queueEmail } from "@/lib/services/mail";
import { effectiveStaffLimit, getPlan, staffCount } from "@/lib/services/plans";
import { appUrl, isEmail } from "@/lib/utils";
import { findMembership, membershipFromUser, mirrorActiveMembership } from "@/lib/services/memberships";
import { STAFF_PERMISSIONS, type StaffPermission } from "@/lib/types";
import type { ActionState } from "@/components/ui/client";

const VALID = new Set<string>(STAFF_PERMISSIONS.map((p) => p.key));

export async function inviteStaffAction(_: ActionState, form: FormData): Promise<ActionState> {
  let s;
  try {
    s = await assertOrgPermission("team.manage");
  } catch (e) {
    return { error: (e as Error).message };
  }
  const name = String(form.get("name") ?? "").trim();
  const email = String(form.get("email") ?? "").trim().toLowerCase();
  const role: "org_admin" | "staff" = form.get("role") === "org_admin" ? "org_admin" : "staff";
  const perms = form.getAll("permissions").map(String).filter((p) => VALID.has(p)) as StaffPermission[];
  if (name.length < 2 || !isEmail(email)) return { error: "Enter a valid name and email." };
  const db = await getDb();
  const plan = getPlan(db, s.org);
  const staffLimit = effectiveStaffLimit(db, s.org);
  if (staffLimit >= 0 && staffCount(db, s.org.id) >= staffLimit) return { error: `Your ${plan.name} plan allows ${staffLimit} team member(s). Upgrade to add more.` };
  const existing = db.users.find((user) => user.email === email);
  if (existing && (existing.organizationId === s.org.id || (db.memberships ?? []).some((membership) => membership.userId === existing.id && membership.organizationId === s.org.id))) {
    return { error: "This person already belongs to your organization." };
  }
  const ctx = await actorContext(s.user);
  try {
  await mutate((d) => {
    const now = new Date().toISOString();
    const already = d.users.find((user) => user.email === email);
    if (already) {
      if (already.role === "super_admin") throw new Error("Platform administrators cannot be added to an organization.");
      d.memberships.push({
        id: newId("mem"), userId: already.id, organizationId: s.org.id, role, status: "active",
        permissions: role === "staff" ? perms : [], createdAt: now, updatedAt: now,
      });
      if (!d.emailTemplates.some((template) => template.key === "staff_added")) {
        d.emailTemplates.push({
          key: "staff_added",
          name: "Added to another organization",
          description: "Sent when an existing user is given access to another organization.",
          subject: "{{inviter}} added you to {{organization}} on {{platformName}}",
          body: "Hi {{name}},\n\n{{inviter}} gave you access to {{organization}}. Sign in and switch workspace to open it.\n\n[[Open AIVEERA|{{link}}]]",
          variables: ["name", "inviter", "organization", "link", "platformName"],
          updatedAt: now,
        });
      }
      queueEmail(d, "staff_added", email, { name: already.name, inviter: s.user.name, organization: s.org.name, link: `${appUrl()}/login` }, s.org);
      recordAudit(d, ctx, { action: "staff.invited", entityType: "user", entityId: already.id, newValue: { name: already.name, email, role, status: "active", membership: true } });
      return;
    }
    const u = {
      id: newId("usr"), name, email, passwordHash: null, role, status: "invited" as const, organizationId: s.org.id, permissions: role === "staff" ? perms : [],
      emailVerified: false, mfaEnabled: false, mfaSecret: null, mfaPendingSecret: null, sessionVersion: 1, failedLogins: 0,
      lockedUntil: null, lastLoginAt: null, createdAt: now, updatedAt: now,
    };
    d.users.push(u);
    d.memberships.push(membershipFromUser(u, s.org.id));
    const token = issueToken(d, u.id, "invite", 24 * 7);
    queueEmail(d, "staff_invite", email, { name, inviter: s.user.name, organization: s.org.name, link: `${appUrl()}/invite/${token}` }, s.org, s.user.locale ?? null);
    recordAudit(d, ctx, { action: "staff.invited", entityType: "user", entityId: u.id, newValue: { name, email, role, status: "invited", permissions: u.permissions } });
  });
  } catch (e) {
    return { error: (e as Error).message };
  }
  revalidatePath("/app/team");
  return { ok: true, message: existing ? `${email} can now open this organization from the workspace switcher.` : `Invitation sent to ${email}.` };
}

export async function updateStaffAction(_: ActionState, form: FormData): Promise<ActionState> {
  let s;
  try {
    s = await assertOrgPermission("team.manage");
  } catch (e) {
    return { error: (e as Error).message };
  }
  const id = String(form.get("id"));
  const perms = form.getAll("permissions").map(String).filter((p) => VALID.has(p)) as StaffPermission[];
  const ctx = await actorContext(s.user);
  try {
    await mutate((d) => {
      const membership = findMembership(d, id, s.org.id);
      const u = d.users.find((x) => x.id === id);
      if (!u || !membership) throw new Error("User not found");
      if (membership.role !== "staff") throw new Error("Organization admins have all permissions.");
      const prev = [...membership.permissions];
      membership.permissions = perms;
      membership.updatedAt = new Date().toISOString();
      if (u.organizationId === s.org.id) {
        u.permissions = perms;
        u.updatedAt = membership.updatedAt;
      }
      recordAudit(d, ctx, { action: "staff.updated", entityType: "user", entityId: u.id, previousValue: { name: u.name, permissions: prev }, newValue: { name: u.name, permissions: perms } });
    });
  } catch (e) {
    return { error: (e as Error).message };
  }
  revalidatePath("/app/team");
  return { ok: true, message: "Permissions updated." };
}

export async function setStaffStatusAction(id: string, status: "active" | "suspended" | "removed") {
  const s = await assertOrgPermission("team.manage");
  if (id === s.user.id) throw new Error("You can't change your own status.");
  const ctx = await actorContext(s.user);
  await mutate((d) => {
    const membership = findMembership(d, id, s.org.id);
    const u = d.users.find((x) => x.id === id);
    if (!u || !membership) return;
    const before = userAccessSnapshot(u);
    if (status === "removed") {
      d.memberships = d.memberships.filter((item) => item.id !== membership.id);
      if (u.organizationId === s.org.id) {
        const next = d.memberships.find((item) => item.userId === u.id && item.status === "active");
        if (next) {
          u.organizationId = next.organizationId;
          u.role = next.role;
          u.permissions = [...next.permissions];
          u.status = next.status;
        } else {
          u.status = "suspended";
          u.organizationId = null;
        }
        u.sessionVersion++;
      }
      recordAudit(d, ctx, { action: "staff.removed", entityType: "user", entityId: id, organizationId: s.org.id, previousValue: { email: u.email, ...before }, newValue: { email: u.email, ...userAccessSnapshot(u) } });
    } else {
      membership.status = status;
      membership.updatedAt = new Date().toISOString();
      if (u.organizationId === s.org.id) {
        u.status = status;
        if (status === "suspended") u.sessionVersion++;
        mirrorActiveMembership(d, u);
      }
      recordAudit(d, ctx, { action: status === "suspended" ? "user.suspended" : "user.activated", entityType: "user", entityId: id, previousValue: { name: u.name, ...before }, newValue: { name: u.name, ...userAccessSnapshot(u) } });
    }
  });
  revalidatePath("/app/team");
}

export async function switchOrganizationAction(form: FormData) {
  const session = await getSession();
  if (!session) redirect("/login");
  const organizationId = String(form.get("organizationId") ?? "");
  await mutate((d) => {
    const user = d.users.find((item) => item.id === session.user.id);
    if (!user) throw new Error("Not signed in");
    mirrorActiveMembership(d, user);
    const membership = findMembership(d, user.id, organizationId);
    if (!membership || membership.status !== "active") throw new Error("You don't have access to that organization.");
    user.organizationId = organizationId;
    user.role = membership.role;
    user.permissions = [...membership.permissions];
    user.status = membership.status;
    user.updatedAt = new Date().toISOString();
  });
  revalidatePath("/app");
  redirect("/app/dashboard");
}
