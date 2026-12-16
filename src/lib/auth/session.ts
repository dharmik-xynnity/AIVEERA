import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { SignJWT, jwtVerify } from "jose";
import { getAppSecret } from "@/lib/crypto";
import { getDb } from "@/lib/db/store";
import type { Organization, Permission, User } from "@/lib/types";
import { hasPermission } from "./rbac";

export const SESSION_COOKIE = "aiveera_session";
export const MFA_COOKIE = "aiveera_mfa";

function key() {
  return new TextEncoder().encode(getAppSecret());
}

type SessionPayload = { sub: string; sv: number; role: string; stage: "full" | "mfa" };

export async function createSessionToken(user: User, stage: "full" | "mfa", hours: number) {
  return new SignJWT({ sv: user.sessionVersion, role: user.role, stage })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(user.id)
    .setIssuedAt()
    .setIssuer("aiveera")
    .setExpirationTime(`${hours}h`)
    .sign(key());
}

async function readToken(token: string | undefined): Promise<SessionPayload | null> {
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, key(), { issuer: "aiveera" });
    return payload as unknown as SessionPayload;
  } catch {
    return null;
  }
}

const cookieBase = () => ({
  httpOnly: true,
  sameSite: "lax" as const,
  secure: process.env.NODE_ENV === "production",
  path: "/",
});

export async function startSession(user: User) {
  const hours = (await getDb()).settings.sessionHours;
  const jar = await cookies();
  jar.set(SESSION_COOKIE, await createSessionToken(user, "full", hours), { ...cookieBase(), maxAge: hours * 3600 });
  jar.delete(MFA_COOKIE);
}

export async function startMfaChallenge(user: User) {
  const jar = await cookies();
  jar.set(MFA_COOKIE, await createSessionToken(user, "mfa", 0.2), { ...cookieBase(), maxAge: 600 });
}

export async function getMfaChallengeUser(): Promise<User | null> {
  const jar = await cookies();
  const p = await readToken(jar.get(MFA_COOKIE)?.value);
  if (!p || p.stage !== "mfa") return null;
  const user = (await getDb()).users.find((u) => u.id === p.sub);
  if (!user || user.sessionVersion !== p.sv || user.status !== "active") return null;
  return user;
}

export async function endSession() {
  const jar = await cookies();
  jar.delete(SESSION_COOKIE);
  jar.delete(MFA_COOKIE);
}

export interface SessionContext {
  user: User;
  org: Organization | null;
}

export async function getSession(): Promise<SessionContext | null> {
  const jar = await cookies();
  const p = await readToken(jar.get(SESSION_COOKIE)?.value);
  if (!p || p.stage !== "full") return null;
  const db = await getDb();
  const user = db.users.find((u) => u.id === p.sub);
  if (!user || user.status !== "active" || user.sessionVersion !== p.sv) return null;
  const org = user.organizationId ? db.organizations.find((o) => o.id === user.organizationId) ?? null : null;
  return { user, org };
}

export async function requireSession(): Promise<SessionContext> {
  const s = await getSession();
  if (!s) redirect("/login");
  return s;
}

export async function requireOrgSession(permission?: Permission): Promise<SessionContext & { org: Organization }> {
  const s = await requireSession();
  if (s.user.role === "super_admin") redirect("/admin");
  if (!s.org) redirect("/login");
  if (permission && !hasPermission(s.user, permission)) redirect("/app/dashboard?denied=1");
  return s as SessionContext & { org: Organization };
}

/** True when platform policy requires this super administrator to enrol MFA before using the console. */
async function mfaEnrolmentRequired(s: SessionContext) {
  if (s.user.role !== "super_admin" || s.user.mfaEnabled) return false;
  const { getDb } = await import("@/lib/db/store");
  return (await getDb()).settings.requireMfaForPlatformAdmins;
}

/**
 * Admin console pages. When platform policy requires MFA and the administrator hasn't enrolled yet, every page
 * except the account page (where MFA is set up) redirects there.
 */
export async function requireSuperAdmin(opts: { allowWithoutMfa?: boolean } = {}): Promise<SessionContext> {
  const s = await requireSession();
  if (s.user.role !== "super_admin") redirect("/app/dashboard");
  if (!opts.allowWithoutMfa && (await mfaEnrolmentRequired(s))) redirect("/admin/account?mfa=required");
  return s;
}

/** For server actions: throws instead of redirecting. */
export async function assertOrgPermission(permission: Permission) {
  const s = await getSession();
  if (!s || !s.org || s.user.role === "super_admin") throw new Error("Not authorized");
  if (!hasPermission(s.user, permission)) throw new Error("You don't have permission to perform this action");
  return s as SessionContext & { org: Organization };
}

export async function assertSuperAdmin() {
  const s = await getSession();
  if (!s || s.user.role !== "super_admin") throw new Error("Not authorized");
  if (await mfaEnrolmentRequired(s)) throw new Error("Set up multi-factor authentication in My account before using the admin console.");
  return s;
}

// ---------------- Recipient portal sessions (AV-73) ----------------
/**
 * Certificate recipients sign in with a magic link and get their own cookie, separate from organization users, so an
 * issuer can also be signed in as a recipient in the same browser. The token is a JWT like the user session, with the
 * recipient role and the account's session version (bumped when the account is merged into another or deleted, which ends its sessions).
 */
export const RECIPIENT_COOKIE = "aiveera_recipient";
const RECIPIENT_SESSION_HOURS = 24 * 14;

export async function startRecipientSession(account: { id: string; sessionVersion: number }) {
  const token = await new SignJWT({ sv: account.sessionVersion, role: "recipient", stage: "full" })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(account.id)
    .setIssuedAt()
    .setIssuer("aiveera")
    .setAudience("recipient")
    .setExpirationTime(`${RECIPIENT_SESSION_HOURS}h`)
    .sign(key());
  (await cookies()).set(RECIPIENT_COOKIE, token, { ...cookieBase(), maxAge: RECIPIENT_SESSION_HOURS * 3600 });
}

export async function endRecipientSession() {
  (await cookies()).delete(RECIPIENT_COOKIE);
}

export async function getRecipientSession() {
  const token = (await cookies()).get(RECIPIENT_COOKIE)?.value;
  if (!token) return null;
  let payload: SessionPayload;
  try {
    payload = (await jwtVerify(token, key(), { issuer: "aiveera", audience: "recipient" })).payload as unknown as SessionPayload;
  } catch {
    return null;
  }
  if (payload.role !== "recipient" || payload.stage !== "full") return null;
  const { getRecipientAccount } = await import("@/lib/services/recipient-accounts");
  const account = await getRecipientAccount(payload.sub);
  if (!account || account.sessionVersion !== payload.sv) return null;
  return { account };
}

export async function requireRecipientSession() {
  const s = await getRecipientSession();
  if (!s) redirect("/me/sign-in");
  return s;
}
