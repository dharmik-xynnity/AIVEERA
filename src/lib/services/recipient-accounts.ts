import { newId, randomToken, sha256 } from "@/lib/crypto";
import { sqlQuery, sqlTransaction } from "@/lib/db/postgres";
import { checkClaim, normalizeEmail, type RecipientAccount, type RecipientEmail } from "@/lib/recipient-portal/core";

/**
 * Recipient accounts (AV-73), stored with SQL outside the in-memory working copy (db/postgres/028_recipient_accounts.sql).
 * Recipients sign in with one-time links; they are not organization users and have no password.
 */

export const MAGIC_LINK_MINUTES = 15;
export const CLAIM_LINK_MINUTES = 60;

type Row = Record<string, unknown>;
type Query = Parameters<Parameters<typeof sqlTransaction>[0]>[0];

const iso = (v: unknown) => (v instanceof Date ? v.toISOString() : String(v));

function toAccount(r: Row): RecipientAccount {
  return {
    id: String(r.id),
    displayName: String(r.display_name ?? ""),
    primaryEmail: String(r.primary_email),
    handle: r.handle ? String(r.handle) : null,
    profilePublic: Boolean(r.profile_public),
    sessionVersion: Number(r.session_version ?? 1),
    locale: r.locale ? String(r.locale) : null,
    lastLoginAt: r.last_login_at ? iso(r.last_login_at) : null,
    createdAt: iso(r.created_at),
    updatedAt: iso(r.updated_at),
  };
}

function toEmail(r: Row): RecipientEmail {
  return { id: String(r.id), accountId: String(r.account_id), email: String(r.email), verifiedAt: iso(r.verified_at) };
}

const isUniqueViolation = (error: unknown) => (error as { code?: string } | null)?.code === "23505";

export async function getRecipientAccount(id: string): Promise<RecipientAccount | null> {
  const res = await sqlQuery("SELECT * FROM recipient_accounts WHERE id = $1 AND deleted_at IS NULL", [id]);
  return res.rows[0] ? toAccount(res.rows[0]) : null;
}

export async function findRecipientAccountByHandle(handle: string): Promise<RecipientAccount | null> {
  const res = await sqlQuery("SELECT * FROM recipient_accounts WHERE handle = $1 AND deleted_at IS NULL", [handle.toLowerCase()]);
  return res.rows[0] ? toAccount(res.rows[0]) : null;
}

/** True when a live account already owns this address. */
export async function emailHasRecipientAccount(email: string) {
  const res = await sqlQuery("SELECT 1 FROM recipient_account_emails WHERE email = $1 AND deleted_at IS NULL", [normalizeEmail(email)]);
  return res.rows.length > 0;
}

export async function listRecipientEmails(accountId: string): Promise<RecipientEmail[]> {
  const res = await sqlQuery("SELECT * FROM recipient_account_emails WHERE account_id = $1 AND deleted_at IS NULL ORDER BY verified_at", [accountId]);
  return res.rows.map(toEmail);
}

export async function hiddenCertificateIds(accountId: string): Promise<Set<string>> {
  const res = await sqlQuery<{ certificate_id: string }>("SELECT certificate_id FROM recipient_hidden_certificates WHERE account_id = $1", [accountId]);
  return new Set(res.rows.map((r) => r.certificate_id));
}

/**
 * A one-time link token for `email`. Earlier links stay valid until they expire or one of them is used, so somebody
 * requesting links for another person's address cannot cancel the link that person is about to open (requests are
 * rate limited per address). Returns the token itself; only its hash is stored.
 */
export async function createRecipientToken(purpose: "sign_in" | "claim", email: string, accountId: string | null, minutes: number) {
  const token = randomToken(32);
  await sqlQuery(
    "INSERT INTO recipient_login_tokens (id, purpose, email, account_id, token_hash, expires_at) VALUES ($1, $2, $3, $4, $5, now() + make_interval(mins => $6))",
    [newId("rtk"), purpose, normalizeEmail(email), accountId, sha256(token), minutes],
  );
  return token;
}

/** The link's email if it can still be used (for the confirmation page; nothing is consumed). */
export async function peekRecipientToken(token: string, purpose: "sign_in" | "claim") {
  if (!token) return null;
  const res = await sqlQuery<{ email: string; account_id: string | null }>(
    "SELECT email, account_id FROM recipient_login_tokens WHERE token_hash = $1 AND purpose = $2 AND used_at IS NULL AND expires_at > now()",
    [sha256(token), purpose],
  );
  return res.rows[0] ? { email: res.rows[0].email, accountId: res.rows[0].account_id } : null;
}

async function takeToken(query: Query, token: string, purpose: "sign_in" | "claim") {
  const res = await query<{ id: string; email: string; account_id: string | null }>(
    "SELECT id, email, account_id FROM recipient_login_tokens WHERE token_hash = $1 AND purpose = $2 AND used_at IS NULL AND expires_at > now() FOR UPDATE",
    [sha256(token), purpose],
  );
  const row = res.rows[0];
  if (!row) return null;
  await query("UPDATE recipient_login_tokens SET used_at = now() WHERE id = $1", [row.id]);
  return row;
}

/** Serializes work on one address across servers (two first sign-ins must not create two accounts). */
async function lockEmail(query: Query, email: string) {
  await query("SELECT pg_advisory_xact_lock(hashtext($1))", [`recipient-email:${email}`]);
}

/**
 * Uses a sign-in link: returns the account that owns the address, creating it on first sign-in.
 * Null when the link is unknown, used or expired.
 */
export async function consumeSignInToken(token: string, locale: string | null) {
  return sqlTransaction(async (query) => {
    const row = await takeToken(query, token, "sign_in");
    if (!row) return null;
    await lockEmail(query, row.email);
    // signed in: the address's other open sign-in links are no longer needed
    await query("UPDATE recipient_login_tokens SET used_at = now() WHERE email = $1 AND purpose = 'sign_in' AND used_at IS NULL", [row.email]);
    const existing = await query("SELECT a.* FROM recipient_account_emails e JOIN recipient_accounts a ON a.id = e.account_id WHERE e.email = $1 AND e.deleted_at IS NULL AND a.deleted_at IS NULL", [row.email]);
    if (existing.rows[0]) {
      const updated = await query("UPDATE recipient_accounts SET last_login_at = now() WHERE id = $1 RETURNING *", [existing.rows[0].id]);
      return { account: toAccount(updated.rows[0]), created: false };
    }
    const id = newId("rac");
    const created = await query(
      "INSERT INTO recipient_accounts (id, primary_email, locale, last_login_at) VALUES ($1, $2, $3, now()) RETURNING *",
      [id, row.email, locale],
    );
    await query("INSERT INTO recipient_account_emails (id, account_id, email) VALUES ($1, $2, $3)", [newId("rae"), id, row.email]);
    return { account: toAccount(created.rows[0]), created: true };
  });
}

/** What the claim page shows: the address, the account that asked for it, and whether another account uses it. */
export async function claimDetails(token: string) {
  if (!token) return null;
  const res = await sqlQuery<{ email: string; account_id: string; requester_email: string; owner_id: string | null }>(
    `SELECT t.email, t.account_id, a.primary_email AS requester_email,
            (SELECT e.account_id FROM recipient_account_emails e WHERE e.email = t.email AND e.deleted_at IS NULL) AS owner_id
       FROM recipient_login_tokens t JOIN recipient_accounts a ON a.id = t.account_id AND a.deleted_at IS NULL
      WHERE t.token_hash = $1 AND t.purpose = 'claim' AND t.used_at IS NULL AND t.expires_at > now()`,
    [sha256(token)],
  );
  const r = res.rows[0];
  if (!r) return null;
  return { email: r.email, requesterId: r.account_id, requesterEmail: r.requester_email, ownerAccountId: r.owner_id };
}

/**
 * Uses a claim link: adds the address to the account that asked for it, only when the person confirming is signed in
 * as that account (see checkClaim). When the address already belongs to another account, that account is merged into
 * this one (its addresses and profile choices move over, then it is closed), with the person's explicit consent.
 * A refused claim leaves the link unused.
 */
export async function consumeClaimToken(token: string, sessionAccountId: string | null, mergeConsent: boolean) {
  return sqlTransaction(async (query) => {
    const res = await query<{ id: string; email: string; account_id: string | null }>(
      "SELECT id, email, account_id FROM recipient_login_tokens WHERE token_hash = $1 AND purpose = 'claim' AND used_at IS NULL AND expires_at > now() FOR UPDATE",
      [sha256(token)],
    );
    const row = res.rows[0];
    if (!row?.account_id) return { error: "invalid" as const };
    await lockEmail(query, row.email);
    const target = await query("SELECT * FROM recipient_accounts WHERE id = $1 AND deleted_at IS NULL FOR UPDATE", [row.account_id]);
    if (!target.rows[0]) return { error: "invalid" as const };
    const owner = await query<{ account_id: string }>("SELECT account_id FROM recipient_account_emails WHERE email = $1 AND deleted_at IS NULL", [row.email]);
    const ownerId = owner.rows[0]?.account_id ?? null;
    const check = checkClaim({ requesterId: row.account_id, sessionAccountId, ownerAccountId: ownerId, mergeConsent });
    if (!check.ok) return { error: check.reason };
    await query("UPDATE recipient_login_tokens SET used_at = now() WHERE id = $1", [row.id]);
    let mergedAccountId: string | null = null;
    if (check.merge && ownerId) {
      mergedAccountId = ownerId;
      await query("UPDATE recipient_account_emails SET account_id = $1 WHERE account_id = $2 AND deleted_at IS NULL", [row.account_id, ownerId]);
      await query(
        "INSERT INTO recipient_hidden_certificates (account_id, certificate_id) SELECT $1, certificate_id FROM recipient_hidden_certificates WHERE account_id = $2 ON CONFLICT DO NOTHING",
        [row.account_id, ownerId],
      );
      await query(
        "UPDATE recipient_accounts SET deleted_at = now(), handle = NULL, profile_public = false, session_version = session_version + 1, updated_at = now() WHERE id = $1",
        [ownerId],
      );
    } else if (!ownerId) {
      await query("INSERT INTO recipient_account_emails (id, account_id, email) VALUES ($1, $2, $3)", [newId("rae"), row.account_id, row.email]);
    }
    const account = await query("UPDATE recipient_accounts SET updated_at = now() WHERE id = $1 RETURNING *", [row.account_id]);
    return { account: toAccount(account.rows[0]), email: row.email, mergedAccountId };
  });
}

export async function updateRecipientProfile(accountId: string, values: { displayName: string; handle: string | null; profilePublic: boolean }): Promise<{ account: RecipientAccount } | { error: string }> {
  try {
    const res = await sqlQuery(
      "UPDATE recipient_accounts SET display_name = $2, handle = $3, profile_public = $4, updated_at = now() WHERE id = $1 AND deleted_at IS NULL RETURNING *",
      [accountId, values.displayName, values.handle, values.profilePublic],
    );
    return res.rows[0] ? { account: toAccount(res.rows[0]) } : { error: "Your account was not found." };
  } catch (error) {
    if (isUniqueViolation(error)) return { error: "That profile address is already taken. Choose another one." };
    throw error;
  }
}

export async function setCertificateHidden(accountId: string, certificateId: string, hidden: boolean) {
  if (hidden) {
    await sqlQuery("INSERT INTO recipient_hidden_certificates (account_id, certificate_id) VALUES ($1, $2) ON CONFLICT DO NOTHING", [accountId, certificateId]);
  } else {
    await sqlQuery("DELETE FROM recipient_hidden_certificates WHERE account_id = $1 AND certificate_id = $2", [accountId, certificateId]);
  }
}

/** Removes an extra address from the account. The primary address cannot be removed. */
export async function removeRecipientEmail(account: RecipientAccount, emailId: string) {
  const res = await sqlQuery<{ email: string }>(
    "UPDATE recipient_account_emails SET deleted_at = now() WHERE id = $1 AND account_id = $2 AND email <> $3 AND deleted_at IS NULL RETURNING email",
    [emailId, account.id, account.primaryEmail],
  );
  return res.rows[0]?.email ?? null;
}

/** Makes one of the account's verified addresses its primary address. */
export async function setPrimaryRecipientEmail(accountId: string, emailId: string) {
  const res = await sqlQuery<{ email: string }>(
    `UPDATE recipient_accounts a SET primary_email = e.email, updated_at = now()
       FROM recipient_account_emails e
      WHERE a.id = $1 AND e.id = $2 AND e.account_id = a.id AND e.deleted_at IS NULL AND a.deleted_at IS NULL
      RETURNING e.email`,
    [accountId, emailId],
  );
  return res.rows[0]?.email ?? null;
}

/**
 * Closes the account (right to erasure): its addresses are released, its profile goes offline, its open links stop
 * working and every session ends. Rows are soft deleted like everywhere else; certificates belong to their issuers.
 */
export async function deleteRecipientAccount(accountId: string) {
  return sqlTransaction(async (query) => {
    const res = await query(
      "UPDATE recipient_accounts SET deleted_at = now(), display_name = '', handle = NULL, profile_public = false, session_version = session_version + 1, updated_at = now() WHERE id = $1 AND deleted_at IS NULL RETURNING id",
      [accountId],
    );
    if (!res.rows[0]) return false;
    await query("UPDATE recipient_account_emails SET deleted_at = now() WHERE account_id = $1 AND deleted_at IS NULL", [accountId]);
    // Profile choices only (no history): removed outright as part of erasure, unlike the soft-deleted rows above.
    await query("DELETE FROM recipient_hidden_certificates WHERE account_id = $1", [accountId]);
    await query("UPDATE recipient_login_tokens SET used_at = now() WHERE account_id = $1 AND used_at IS NULL", [accountId]);
    return true;
  });
}
