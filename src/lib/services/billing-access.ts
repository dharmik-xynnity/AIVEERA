import { assertOrgPermission, assertSuperAdmin, getSession } from "@/lib/auth/session";

/** Who may see an organization's transactions: its billing managers, and platform administrators. */
export async function billingViewer(): Promise<{ orgId: string | null; admin: boolean } | null> {
  const s = await getSession();
  if (!s) return null;
  try {
    if (s.user.role === "super_admin") {
      await assertSuperAdmin();
      return { orgId: null, admin: true };
    }
    return { orgId: (await assertOrgPermission("billing.manage")).org.id, admin: false };
  } catch {
    return null;
  }
}
