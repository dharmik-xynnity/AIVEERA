"use server";

import bcrypt from "bcryptjs";
import { redirect } from "next/navigation";
import { z } from "zod";
import { getDb, mutate } from "@/lib/db/store";
import { newId, randomCode } from "@/lib/crypto";
import { endSession, getMfaChallengeUser, getSession, startMfaChallenge, startSession } from "@/lib/auth/session";
import { landingFor } from "@/lib/auth/landing";
import { issueToken, findValidToken } from "@/lib/auth/tokens";
import { verifyMfaCode } from "@/lib/auth/mfa";
import { getClientInfo, passwordIssues, rateLimit } from "@/lib/security";
import { getLocale } from "@/lib/i18n/server";
import { actorContext, recordAudit } from "@/lib/services/audit";
import { queueEmail } from "@/lib/services/mail";
import { appUrl, slugify } from "@/lib/utils";
import { resolveCountry } from "@/lib/services/countries";
import { acceptTerms } from "@/lib/services/legal";
import type { ActionState } from "@/components/ui/client";
import type { Organization, User } from "@/lib/types";

const DUMMY_HASH = bcrypt.hashSync("aivira-timing-equalizer", 10);

export async function loginAction(_: ActionState, form: FormData): Promise<ActionState> {
  const email = String(form.get("email") ?? "").trim().toLowerCase();
  const password = String(form.get("password") ?? "");
  const next = String(form.get("next") ?? "");
  const client = await getClientInfo();
  // per network (burst + hourly, against credential stuffing across many emails) and per account
  if (!(await rateLimit(`login-ip:${client.ip}`, 20)).allowed || !(await rateLimit(`login-ip-hour:${client.ip}`, 100, 3600_000)).allowed || !(await rateLimit(`login-email:${email}`, 8)).allowed) {
    return { error: "Too many sign-in attempts. Please wait a minute and try again." };
  }
  const db = await getDb();
  const user = db.users.find((u) => u.email === email);
  const fail = async (msg = "Invalid email or password.") => {
    if (user) {
      await mutate((d) => {
        const u = d.users.find((x) => x.id === user.id)!;
        u.failedLogins++;
        if (u.failedLogins >= d.settings.maxFailedLogins) {
          u.lockedUntil = new Date(Date.now() + 15 * 60_000).toISOString();
          u.failedLogins = 0;
        }
        recordAudit(d, { user: { id: u.id, name: u.name }, organizationId: u.organizationId, client }, { action: "user.login_failed", entityType: "user", entityId: u.id });
      });
    }
    return { error: msg };
  };
  if (!user || !user.passwordHash) {
    await bcrypt.compare(password, DUMMY_HASH); // timing equalization
    return await fail();
  }
  if (user.lockedUntil && new Date(user.lockedUntil).getTime() > Date.now()) {
    return { error: "Account temporarily locked after repeated failed sign-ins. Try again in 15 minutes or reset your password." };
  }
  if (!(await bcrypt.compare(password, user.passwordHash))) return await fail();
  if (user.status === "suspended") return { error: "This account has been suspended. Contact your administrator." };
  if (user.status === "invited") return { error: "Please accept your invitation email to activate this account." };
  if (db.settings.requireEmailVerification && !user.emailVerified) {
    return { error: "Please verify your email address first. Check your inbox for the verification link.", data: { unverified: email } };
  }
  if (user.mfaEnabled && user.mfaSecret) {
    await startMfaChallenge(user);
    redirect(`/login/mfa${next ? `?next=${encodeURIComponent(next)}` : ""}`);
  }
  await mutate((d) => {
    const u = d.users.find((x) => x.id === user.id)!;
    u.failedLogins = 0;
    u.lockedUntil = null;
    u.lastLoginAt = new Date().toISOString();
    recordAudit(d, { user: { id: u.id, name: u.name }, organizationId: u.organizationId, client }, { action: "user.login", entityType: "user", entityId: u.id, metadata: { method: "password" } });
  });
  await startSession(user);
  redirect(landingFor(user, next));
}

export async function mfaAction(_: ActionState, form: FormData): Promise<ActionState> {
  const user = await getMfaChallengeUser();
  if (!user || !user.mfaSecret) return { error: "Your sign-in session expired. Please sign in again." };
  const client = await getClientInfo();
  if (!(await rateLimit(`mfa:${user.id}`, 6)).allowed || !(await rateLimit(`mfa-ip:${client.ip}`, 30, 600_000)).allowed) return { error: "Too many attempts. Wait a minute." };
  if (!verifyMfaCode(String(form.get("code") ?? ""), user.mfaSecret)) return { error: "Invalid authentication code." };
  await mutate((d) => {
    const u = d.users.find((x) => x.id === user.id)!;
    u.lastLoginAt = new Date().toISOString();
    recordAudit(d, { user: { id: u.id, name: u.name }, organizationId: u.organizationId, client }, { action: "user.login", entityType: "user", entityId: u.id, metadata: { method: "password+totp" } });
  });
  await startSession(user);
  redirect(landingFor(user, String(form.get("next") ?? "")));
}

const registerSchema = z.object({
  name: z.string().trim().min(2, "Enter your full name").max(100),
  email: z.string().trim().toLowerCase().email("Enter a valid email"),
  password: z.string().max(200),
  organization: z.string().trim().min(2, "Enter your organization name").max(120),
  website: z.string().trim().max(200).optional(),
  country: z.string().trim().max(2).optional(),
  terms: z.literal("on", { error: "You must accept the terms" }),
});

export async function registerAction(_: ActionState, form: FormData): Promise<ActionState> {
  const db = await getDb();
  if (!db.settings.allowRegistration) return { error: "New registrations are currently disabled." };
  const client = await getClientInfo();
  if (!(await rateLimit(`register:${client.ip}`, 5, 10 * 60_000)).allowed) return { error: "Too many registrations from this network. Try later." };
  const parsed = registerSchema.safeParse(Object.fromEntries(form));
  // collect every problem (fields, password, country) so they are all shown at once
  const fe: Record<string, string> = {};
  if (!parsed.success) for (const i of parsed.error.issues) fe[String(i.path[0])] ??= i.message;
  const issues = passwordIssues(String(form.get("password") ?? ""), db.settings.passwordMinLength);
  if (issues.length) fe.password ??= `Password needs ${issues.join(", ")}.`;
  const country = resolveCountry(db, String(form.get("country") ?? "").trim());
  if (country === null) fe.country ??= "Choose a country from the list";
  if (!parsed.success || country === null || Object.keys(fe).length) return { error: "Please fix the highlighted fields.", fieldErrors: fe };
  const v = parsed.data;
  if (db.users.some((u) => u.email === v.email)) return { error: "An account with this email already exists.", fieldErrors: { email: "Email already registered" } };

  const now = new Date().toISOString();
  const passwordHash = await bcrypt.hash(v.password, 12);
  const locale = await getLocale();
  const created = await mutate((d) => {
    const org: Organization = {
      id: newId("org"), orgCode: `ORG-${randomCode(6)}`, name: v.organization, slug: slugify(v.organization), logo: null,
      website: v.website ?? "", email: v.email, phone: "", address: "", country, description: "", registrationNumber: "",
      verificationStatus: d.settings.requireOrgVerification ? "pending" : "verified", verificationNote: null, planId: "free", billingCycle: "monthly",
      branding: { primaryColor: "#1d4ed8", accentColor: "#0ea5e9", verifyHeadline: "", emailFooter: "", hidePoweredBy: false },
      aiExtraCredits: 0,
      customDomain: null, customDomainVerified: false,
      settings: { sendIssueEmail: true, notifyOnRevoke: true, expiryReminders: true, reminderDays: [30, 7], publicRevocationReason: true },
      createdAt: now, updatedAt: now,
    };
    const user: User = {
      id: newId("usr"), name: v.name, email: v.email, passwordHash, role: "org_admin", status: "active", organizationId: org.id,
      permissions: [], emailVerified: !d.settings.requireEmailVerification, mfaEnabled: false, mfaSecret: null, mfaPendingSecret: null,
      sessionVersion: 1, failedLogins: 0, lockedUntil: null, lastLoginAt: null, locale, createdAt: now, updatedAt: now,
    };
    d.organizations.push(org);
    d.users.push(user);
    const ctx = { user: { id: user.id, name: user.name }, organizationId: org.id, client };
    recordAudit(d, ctx, { action: "user.registered", entityType: "user", entityId: user.id });
    recordAudit(d, ctx, { action: "organization.registered", entityType: "organization", entityId: org.id, newValue: { name: org.name } });
    if (d.settings.requireEmailVerification) {
      const token = issueToken(d, user.id, "email_verify", 24);
      queueEmail(d, "email_verification", user.email, { name: user.name, link: `${appUrl()}/verify-email?token=${token}` });
    }
    return { id: user.id, name: user.name, organizationId: org.id };
  });
  // the checkbox accepted the terms version shown on the form; if a newer one was published meanwhile, the console asks again
  await recordTermsAcceptance(created, form, "registration", client);
  redirect(`/check-email?email=${encodeURIComponent(v.email)}`);
}

export async function resendVerificationAction(_: ActionState, form: FormData): Promise<ActionState> {
  const email = String(form.get("email") ?? "").trim().toLowerCase();
  const client = await getClientInfo();
  if (!(await rateLimit(`resend:${client.ip}`, 3)).allowed) return { error: "Please wait before requesting another email." };
  if (email && !(await rateLimit(`resend-hour:${email}`, 3, 3600_000)).allowed) {
    return { error: "Please wait before requesting another email." };
  }
  await mutate((d) => {
    const u = d.users.find((x) => x.email === email && !x.emailVerified);
    if (u) {
      const token = issueToken(d, u.id, "email_verify", 24);
      queueEmail(d, "email_verification", u.email, { name: u.name, link: `${appUrl()}/verify-email?token=${token}` });
    }
  });
  return { ok: true, message: "If the address is registered and unverified, a new verification email is on its way." };
}

export async function forgotPasswordAction(_: ActionState, form: FormData): Promise<ActionState> {
  const email = String(form.get("email") ?? "").trim().toLowerCase();
  const client = await getClientInfo();
  if (!(await rateLimit(`forgot:${client.ip}`, 5)).allowed) return { error: "Too many requests. Please wait a minute." };
  await mutate((d) => {
    const u = d.users.find((x) => x.email === email && x.status !== "suspended");
    if (u) {
      const token = issueToken(d, u.id, "password_reset", 1);
      queueEmail(d, "password_reset", u.email, { name: u.name, link: `${appUrl()}/reset-password?token=${token}` });
    }
  });
  // Always identical response — prevents account enumeration.
  return { ok: true, message: "If an account exists for that email, we've sent a password reset link. It expires in 1 hour." };
}

export async function resetPasswordAction(_: ActionState, form: FormData): Promise<ActionState> {
  const token = String(form.get("token") ?? "");
  const password = String(form.get("password") ?? "");
  const confirm = String(form.get("confirm") ?? "");
  const db = await getDb();
  if (password !== confirm) return { error: "Passwords do not match." };
  const issues = passwordIssues(password, db.settings.passwordMinLength);
  if (issues.length) return { error: `Password needs ${issues.join(", ")}.` };
  const t = findValidToken(db, token, "password_reset");
  if (!t) return { error: "This reset link is invalid or has expired. Request a new one." };
  const hash = await bcrypt.hash(password, 12);
  const client = await getClientInfo();
  await mutate((d) => {
    const tok = d.tokens.find((x) => x.id === t.id)!;
    tok.usedAt = new Date().toISOString();
    const u = d.users.find((x) => x.id === t.userId)!;
    u.passwordHash = hash;
    u.sessionVersion++; // sign out all sessions
    u.failedLogins = 0;
    u.lockedUntil = null;
    u.emailVerified = true;
    u.updatedAt = new Date().toISOString();
    recordAudit(d, { user: { id: u.id, name: u.name }, organizationId: u.organizationId, client }, { action: "user.password_reset", entityType: "user", entityId: u.id });
  });
  redirect("/login?reset=1");
}

/** Records the terms acceptance given by a form's checkbox (hidden termsDocumentId). Never fails the sign-up. */
async function recordTermsAcceptance(user: Pick<User, "id" | "name" | "organizationId">, form: FormData, source: "registration" | "invite", client: Awaited<ReturnType<typeof getClientInfo>>) {
  const documentId = String(form.get("termsDocumentId") ?? "");
  if (!documentId || form.get("terms") !== "on") return;
  try {
    if (await acceptTerms(user.id, documentId, source, client)) {
      await mutate((d) => recordAudit(d, { user: { id: user.id, name: user.name }, organizationId: user.organizationId, client }, {
        action: "legal.terms_accepted", entityType: "legal_document", entityId: documentId, metadata: { source },
      }));
    }
  } catch (error) {
    // the acceptance window in the console asks again
    console.error("[legal] could not record terms acceptance:", (error as Error).message);
  }
}

export async function acceptInviteAction(_: ActionState, form: FormData): Promise<ActionState> {
  const token = String(form.get("token") ?? "");
  const name = String(form.get("name") ?? "").trim();
  const password = String(form.get("password") ?? "");
  const db = await getDb();
  const issues = passwordIssues(password, db.settings.passwordMinLength);
  if (name.length < 2) return { error: "Enter your name." };
  if (issues.length) return { error: `Password needs ${issues.join(", ")}.` };
  // the form shows the checkbox (and termsDocumentId) when terms are published; without it the console asks instead
  if (form.get("termsDocumentId") && form.get("terms") !== "on") return { error: "You must accept the terms" };
  const t = findValidToken(db, token, "invite");
  if (!t) return { error: "This invitation is invalid or has expired." };
  const hash = await bcrypt.hash(password, 12);
  const client = await getClientInfo();
  const user = await mutate((d) => {
    d.tokens.find((x) => x.id === t.id)!.usedAt = new Date().toISOString();
    const u = d.users.find((x) => x.id === t.userId)!;
    Object.assign(u, { name, passwordHash: hash, status: "active", emailVerified: true, updatedAt: new Date().toISOString(), lastLoginAt: new Date().toISOString() });
    recordAudit(d, { user: { id: u.id, name: u.name }, organizationId: u.organizationId, client }, { action: "user.login", entityType: "user", entityId: u.id, metadata: { method: "invite" } });
    return u;
  });
  await recordTermsAcceptance(user, form, "invite", client);
  await startSession(user);
  redirect("/app/dashboard");
}

export async function logoutAction() {
  const s = await getSession();
  if (s) {
    const ctx = await actorContext(s.user);
    await mutate((d) => recordAudit(d, ctx, { action: "user.logout", entityType: "user", entityId: s.user.id }));
  }
  await endSession();
  redirect("/login");
}
