import type { Permission, User } from "@/lib/types";

/** Role-based access control (SRS §3, §30). Org admins hold every org permission; staff hold an explicit grant list. */
export function hasPermission(user: Pick<User, "role" | "permissions">, permission: Permission) {
  if (user.role === "org_admin") return true;
  if (user.role === "super_admin") return false;
  return (user.permissions as string[]).includes(permission);
}

export const ROLE_LABEL: Record<User["role"], string> = {
  super_admin: "Super Administrator",
  org_admin: "Organization Admin",
  staff: "Staff",
};
