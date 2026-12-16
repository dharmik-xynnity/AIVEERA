"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { endRecipientSession, getRecipientSession, startRecipientSession } from "@/lib/auth/session";
import { getDb, mutate } from "@/lib/db/store";
import { getLocale } from "@/lib/i18n/server";
import { certificatesForEmails, checkHandle, normalizeEmail, type RecipientAccount } from "@/lib/recipient-portal/core";
import { getClientInfo, rateLimit, type ClientInfo } from "@/lib/security";
import { recordAudit } from "@/lib/services/audit";
import { queueEmail } from "@/lib/services/mail";
import {
  CLAIM_LINK_MINUTES, MAGIC_LINK_MINUTES, consumeClaimToken, consumeSignInToken, createRecipientToken, deleteRecipientAccount,
  emailHasRecipientAccount, listRecipientEmails, removeRecipientEmail, setCertificateHidden, setPrimaryRecipientEmail, updateRecipientProfile,
} from "@/lib/services/recipient-accounts";
import { appUrl, maskEmail } from "@/lib/utils";
import type { ActionState } from "@/components/ui/client";
import { isIssued } from "@/lib/certificate/status";

const emailSchema = z.string().trim().toLowerCase().email().max(200);

/** Audit entry for something a recipient did. Recipients are not users, so the account is the entity. */
async function audit(account: Pick<RecipientAccount, "id">, client: ClientInfo, action: string, extra: { metadata?: Record<string, unknown>; certificateNumber?: string; organizationId?: string } = {}) {
  await mutate((d) =>
    recordAudit(d, { user: null, organizationId: null, client }, {
      action, entityType: "recipient_account", entityId: account.id, certificateNumber: extra.certificateNumber ?? null,
      organizationId: extra.organizationId ?? null, metadata: extra.metadata ?? null,
    }),
  );
}

async function requireAccount() {
  const s = await getRecipientSession();
  if (!s) throw new Error("Your session has ended. Please sign in again.");
  return s.account;
}

const SENT = "If certificates were issued to that email, a sign-in link is on its way. It works once and expires in 15 minutes.";

/** Step 1 of sign-in: email a one-time link. The answer is the same whether or not the address is known. */
export async function requestRecipientLinkAction(_: ActionState, form: FormData): Promise<ActionState> {
  const parsed = emailSchema.safeParse(form.get("email"));
  if (!parsed.success) return { error: "Enter a valid email address.", fieldErrors: { email: "Enter a valid email address." } };
  const email = parsed.data;
  const client = await getClientInfo();
  const limited = !(await rateLimit(`recipient-link-ip:${client.ip}`, 5)).allowed
    || !(await rateLimit(`recipient-link-ip-hour:${client.ip}`, 30, 3600_000)).allowed
    || !(await rateLimit(`recipient-signin-email:${email}`, 3, 15 * 60_000)).allowed;
  if (limited) return { error: "Too many sign-in links were requested. Please wait a few minutes and try again." };

  const db = await getDb();
  const known = db.certificates.some((c) => isIssued(c) && c.recipientEmail && normalizeEmail(c.recipientEmail) === email)
    || (await emailHasRecipientAccount(email));
  if (known) {
    const token = await createRecipientToken("sign_in", email, null, MAGIC_LINK_MINUTES);
    const locale = await getLocale();
    await mutate((d) => {
      queueEmail(d, "recipient_magic_link", email, { email, link: `${appUrl()}/me/auth?token=${token}`, minutes: String(MAGIC_LINK_MINUTES) }, null, locale);
    });
  }
  return { ok: true, message: SENT, data: { email } };
}

/** Step 2 of sign-in: the recipient confirms on the page the link opened (so mail scanners cannot use the link). */
export async function confirmRecipientSignInAction(_: ActionState, form: FormData): Promise<ActionState> {
  const client = await getClientInfo();
  if (!(await rateLimit(`recipient-confirm-ip:${client.ip}`, 20)).allowed) return { error: "Too many attempts. Please wait a minute." };
  const result = await consumeSignInToken(String(form.get("token") ?? ""), await getLocale());
  if (!result) return { error: "This sign-in link is invalid, was already used or has expired. Request a new one." };
  await startRecipientSession(result.account);
  if (result.created) await audit(result.account, client, "recipient.account_created", { metadata: { email: maskEmail(result.account.primaryEmail) } });
  await audit(result.account, client, "recipient.login", { metadata: { method: "magic_link" } });
  redirect("/me");
}

export async function recipientSignOutAction() {
  await endRecipientSession();
  redirect("/me/sign-in");
}

const profileSchema = z.object({
  displayName: z.string().trim().max(80, "Use at most 80 characters."),
  handle: z.string().trim().max(40).optional().default(""),
  profilePublic: z.literal("on").optional(),
});

export async function updateRecipientProfileAction(_: ActionState, form: FormData): Promise<ActionState> {
  const account = await requireAccount();
  const parsed = profileSchema.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { error: "Please fix the highlighted fields.", fieldErrors: { displayName: parsed.error.issues[0].message } };
  let handle: string | null = null;
  if (parsed.data.handle) {
    const checked = checkHandle(parsed.data.handle);
    if ("error" in checked) return { error: checked.error, fieldErrors: { handle: checked.error } };
    handle = checked.handle;
  }
  const profilePublic = parsed.data.profilePublic === "on";
  if (profilePublic && !handle) return { error: "Choose a profile address to make your profile public.", fieldErrors: { handle: "Choose a profile address to make your profile public." } };
  const result = await updateRecipientProfile(account.id, { displayName: parsed.data.displayName, handle, profilePublic });
  if ("error" in result) return { error: result.error, fieldErrors: { handle: result.error } };
  await audit(account, await getClientInfo(), "recipient.profile_updated", {
    metadata: { handle, profilePublic, previousHandle: account.handle, previousProfilePublic: account.profilePublic },
  });
  revalidatePath("/me");
  return { ok: true, message: "Profile saved." };
}

/** Shows or hides one of the recipient's own certificates on their public profile. */
export async function setCertificateVisibilityAction(certificateId: string, hidden: boolean): Promise<ActionState> {
  const account = await requireAccount();
  const emails = (await listRecipientEmails(account.id)).map((e) => e.email);
  const item = certificatesForEmails(await getDb(), emails).find((c) => c.certificate.id === certificateId);
  if (!item) return { error: "Certificate not found." };
  await setCertificateHidden(account.id, certificateId, hidden);
  await audit(account, await getClientInfo(), hidden ? "recipient.certificate_hidden" : "recipient.certificate_shown", {
    certificateNumber: item.certificate.certificateNumber,
  });
  revalidatePath("/me");
  return { ok: true, message: hidden ? "Hidden from your public profile." : "Shown on your public profile." };
}

/** Claim flow: send a confirmation link to another address of the recipient. */
export async function addRecipientEmailAction(_: ActionState, form: FormData): Promise<ActionState> {
  const account = await requireAccount();
  const parsed = emailSchema.safeParse(form.get("email"));
  if (!parsed.success) return { error: "Enter a valid email address.", fieldErrors: { email: "Enter a valid email address." } };
  const email = parsed.data;
  if ((await listRecipientEmails(account.id)).some((e) => e.email === email)) return { error: "This email is already on your account." };
  const client = await getClientInfo();
  if (!(await rateLimit(`recipient-claim:${account.id}`, 5, 3600_000)).allowed || !(await rateLimit(`recipient-claim-email:${email}`, 3, 15 * 60_000)).allowed) {
    return { error: "Too many confirmation emails were requested. Please wait a few minutes and try again." };
  }
  const token = await createRecipientToken("claim", email, account.id, CLAIM_LINK_MINUTES);
  const locale = await getLocale();
  await mutate((d) => {
    queueEmail(d, "recipient_email_claim", email, {
      accountEmail: account.primaryEmail, email, link: `${appUrl()}/me/claim?token=${token}`, minutes: String(CLAIM_LINK_MINUTES),
    }, null, locale);
    recordAudit(d, { user: null, organizationId: null, client }, {
      action: "recipient.email_claim_requested", entityType: "recipient_account", entityId: account.id, metadata: { email: maskEmail(email) },
    });
  });
  return { ok: true, message: "We sent a confirmation link to {0}. Open it to add the address to your account.".replace("{0}", email) };
}

const CLAIM_REFUSED: Record<"invalid" | "sign_in" | "wrong_account" | "consent", string> = {
  invalid: "This confirmation link is invalid, was already used or has expired.",
  sign_in: "Sign in to the account that asked for this address, then open the link again.",
  wrong_account: "This link was sent for a different account. Sign in to the account that asked for this address, then open the link again.",
  consent: "Tick the box to agree to merge the other account into yours.",
};

/**
 * Claim flow: the link from the other address was opened and confirmed. Only the signed-in account that asked for the
 * address can confirm it; nobody is signed in by this link.
 */
export async function confirmRecipientClaimAction(_: ActionState, form: FormData): Promise<ActionState> {
  const client = await getClientInfo();
  if (!(await rateLimit(`recipient-confirm-ip:${client.ip}`, 20)).allowed) return { error: "Too many attempts. Please wait a minute." };
  const session = await getRecipientSession();
  const result = await consumeClaimToken(String(form.get("token") ?? ""), session?.account.id ?? null, form.get("mergeConsent") === "on");
  if ("error" in result && result.error) return { error: CLAIM_REFUSED[result.error] };
  if (!("account" in result) || !result.account) return { error: CLAIM_REFUSED.invalid };
  await audit(result.account, client, "recipient.email_added", { metadata: { email: maskEmail(result.email) } });
  if (result.mergedAccountId) await audit(result.account, client, "recipient.accounts_merged", { metadata: { mergedAccountId: result.mergedAccountId, email: maskEmail(result.email) } });
  redirect(`/me?claimed=${result.mergedAccountId ? "merged" : "added"}`);
}

export async function removeRecipientEmailAction(emailId: string): Promise<ActionState> {
  const account = await requireAccount();
  const removed = await removeRecipientEmail(account, emailId);
  if (!removed) return { error: "This email cannot be removed. Make another address primary first." };
  await audit(account, await getClientInfo(), "recipient.email_removed", { metadata: { email: maskEmail(removed) } });
  revalidatePath("/me");
  return { ok: true, message: "Email removed." };
}

export async function setPrimaryRecipientEmailAction(emailId: string): Promise<ActionState> {
  const account = await requireAccount();
  const email = await setPrimaryRecipientEmail(account.id, emailId);
  if (!email) return { error: "Email not found." };
  await audit(account, await getClientInfo(), "recipient.primary_email_changed", { metadata: { email: maskEmail(email) } });
  revalidatePath("/me");
  return { ok: true, message: "Primary email changed." };
}

/** Right to erasure: closes the account after the recipient types their primary email. */
export async function deleteRecipientAccountAction(_: ActionState, form: FormData): Promise<ActionState> {
  const account = await requireAccount();
  if (normalizeEmail(String(form.get("confirm") ?? "")) !== account.primaryEmail) {
    return { error: "Type your primary email to confirm.", fieldErrors: { confirm: "Type your primary email to confirm." } };
  }
  const client = await getClientInfo();
  if (!(await deleteRecipientAccount(account.id))) return { error: "Your account was not found." };
  await audit(account, client, "recipient.account_deleted", { metadata: { email: maskEmail(account.primaryEmail) } });
  await endRecipientSession();
  redirect("/me/sign-in?deleted=1");
}
