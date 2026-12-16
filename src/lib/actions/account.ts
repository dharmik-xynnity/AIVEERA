"use server";

import bcrypt from "bcryptjs";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { endSession, getSession, startSession } from "@/lib/auth/session";
import { mfaQrDataUrl, newMfaSecret, verifyMfaCode } from "@/lib/auth/mfa";
import { getDb, mutate } from "@/lib/db/store";
import { passwordIssues } from "@/lib/security";
import { actorContext, recordAudit } from "@/lib/services/audit";
import type { ActionState } from "@/components/ui/client";

async function me() {
  const s = await getSession();
  if (!s) throw new Error("Not signed in");
  return s;
}

export async function updateProfileAction(_: ActionState, form: FormData): Promise<ActionState> {
  const s = await me();
  const name = String(form.get("name") ?? "").trim().slice(0, 100);
  if (name.length < 2) return { error: "Enter your name." };
  const ctx = await actorContext(s.user);
  await mutate((d) => {
    const u = d.users.find((x) => x.id === s.user.id)!;
    const prev = u.name;
    u.name = name;
    if (prev !== name) recordAudit(d, ctx, { action: "user.updated", entityType: "user", entityId: u.id, previousValue: { name: prev }, newValue: { name } });
  });
  revalidatePath("/", "layout");
  return { ok: true, message: "Profile updated." };
}

export async function changePasswordAction(_: ActionState, form: FormData): Promise<ActionState> {
  const s = await me();
  const current = String(form.get("current") ?? "");
  const next = String(form.get("password") ?? "");
  if (s.user.passwordHash && !(await bcrypt.compare(current, s.user.passwordHash))) return { error: "Current password is incorrect." };
  const issues = passwordIssues(next, (await getDb()).settings.passwordMinLength);
  if (issues.length) return { error: `New password needs ${issues.join(", ")}.` };
  const hash = await bcrypt.hash(next, 12);
  const ctx = await actorContext(s.user);
  const user = await mutate((d) => {
    const u = d.users.find((x) => x.id === s.user.id)!;
    u.passwordHash = hash;
    u.sessionVersion++;
    recordAudit(d, ctx, { action: "user.password_reset", entityType: "user", entityId: u.id, previousValue: { password: "••••••••", activeSessions: "all devices" }, newValue: { password: "changed", activeSessions: "this device only" }, metadata: { via: "account" } });
    return u;
  });
  await startSession(user); // re-issue session for this device; other sessions are invalidated
  return { ok: true, message: "Password changed. Other sessions have been signed out." };
}

export async function beginMfaSetupAction(): Promise<{ qr: string; secret: string }> {
  const s = await me();
  const secret = newMfaSecret();
  await mutate((d) => {
    d.users.find((u) => u.id === s.user.id)!.mfaPendingSecret = secret;
  });
  const { qr } = await mfaQrDataUrl(s.user.email, secret, (await getDb()).settings.platformName);
  return { qr, secret };
}

export async function confirmMfaAction(_: ActionState, form: FormData): Promise<ActionState> {
  const s = await me();
  const u = (await getDb()).users.find((x) => x.id === s.user.id)!;
  if (!u.mfaPendingSecret) return { error: "Start MFA setup first." };
  if (!verifyMfaCode(String(form.get("code") ?? ""), u.mfaPendingSecret)) return { error: "That code is invalid. Check your device time and try again." };
  const ctx = await actorContext(s.user);
  await mutate((d) => {
    const x = d.users.find((y) => y.id === s.user.id)!;
    x.mfaSecret = x.mfaPendingSecret;
    x.mfaPendingSecret = null;
    x.mfaEnabled = true;
    recordAudit(d, ctx, { action: "user.mfa_enabled", entityType: "user", entityId: x.id, previousValue: { mfaEnabled: false }, newValue: { mfaEnabled: true } });
  });
  revalidatePath("/", "layout");
  return { ok: true, message: "Two-factor authentication is now enabled." };
}

export async function disableMfaAction(_: ActionState, form: FormData): Promise<ActionState> {
  const s = await me();
  if (!s.user.mfaSecret || !verifyMfaCode(String(form.get("code") ?? ""), s.user.mfaSecret)) return { error: "Invalid authentication code." };
  const policy = (await getDb()).settings;
  if (s.user.role === "super_admin" ? policy.requireMfaForPlatformAdmins : policy.enforceMfaForPrivileged && s.user.role !== "staff") {
    return { error: "MFA is required for administrators by platform policy." };
  }
  const ctx = await actorContext(s.user);
  await mutate((d) => {
    const x = d.users.find((y) => y.id === s.user.id)!;
    x.mfaEnabled = false;
    x.mfaSecret = null;
    recordAudit(d, ctx, { action: "user.mfa_disabled", entityType: "user", entityId: x.id, previousValue: { mfaEnabled: true }, newValue: { mfaEnabled: false } });
  });
  revalidatePath("/", "layout");
  return { ok: true, message: "Two-factor authentication disabled." };
}

export async function signOutEverywhereAction() {
  const s = await me();
  await mutate((d) => {
    d.users.find((u) => u.id === s.user.id)!.sessionVersion++;
  });
  await endSession();
  redirect("/login");
}
