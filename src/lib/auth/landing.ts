import type { User } from "@/lib/types";

/** Where to go after sign-in: the requested page if it is ours and belongs to this kind of account. */
export function landingFor(user: Pick<User, "role">, next?: string | null) {
  if (next && next.startsWith("/") && !next.startsWith("//") && !next.includes("\\")) {
    if (next === "/docs" || next.startsWith("/docs/")) return next;
    if (user.role === "super_admin" && (next === "/admin" || next.startsWith("/admin/"))) return next;
    if (user.role !== "super_admin" && (next === "/app" || next.startsWith("/app/"))) return next;
  }
  return user.role === "super_admin" ? "/admin" : "/app/dashboard";
}
