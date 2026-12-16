import crypto from "node:crypto";
import type { Database, Organization, PdfSigningCertificate } from "@/lib/types";
import { newId } from "@/lib/crypto";
import { decryptSecret, encryptSecret } from "@/lib/ai/secret-box";
import { getDb, mutate } from "@/lib/db/store";
import { hasFeature } from "@/lib/services/plans";
import { queueEmail } from "@/lib/services/mail";
import { appUrl, formatDate } from "@/lib/utils";
import { readPkcs12, Pkcs12Error } from "./pkcs12";
import { createSelfSignedCertificate } from "./x509";
import { requestTimestamp } from "./tsa";
import type { PdfSigner } from "./pades";

/**
 * Which certificate signs an organization's PDFs (AV-70):
 *   1. the organization's own uploaded certificate, while its plan includes 'pdf_signing' and it has not expired;
 *   2. otherwise the platform certificate a platform administrator uploaded in Admin > Platform & security
 *      (organization_id NULL), ideally from a CA on the Adobe Approved Trust List;
 *   3. without one (or once it has expired), a self-signed platform certificate generated and stored (renewed 30 days
 *      before it expires).
 * Signing on/off and the time-stamp authority are platform settings (platform_settings.pdf_signing_enabled,
 * pdf_tsa_url).
 */

export const REMINDER_DAYS = 30;
const DAY = 864e5;

export const pdfSigningEnabled = (db: Database) => db.settings.pdfSigningEnabled !== false;

/** The time-stamp authority to use, or null for none. */
export const tsaUrlOf = (db: Database) => db.settings.pdfTsaUrl?.trim() || null;

export function organizationPdfCertificate(db: Database, orgId: string | null) {
  return (db.pdfSigningCertificates ?? []).find((c) => c.organizationId === orgId && c.status === "active") ?? null;
}

const chainOf = (c: PdfSigningCertificate) => c.chain.map((b) => Buffer.from(b, "base64"));

const keyCache = new Map<string, crypto.KeyObject>();
function keyOf(c: PdfSigningCertificate) {
  let key = keyCache.get(c.id);
  if (!key) {
    key = crypto.createPrivateKey(decryptSecret(c.privateKey));
    if (keyCache.size > 200) keyCache.clear();
    keyCache.set(c.id, key);
  }
  return key;
}

/** Builds a stored record from a key and its chain (leaf first). */
function record(orgId: string | null, key: crypto.KeyObject, chain: Buffer[], source: PdfSigningCertificate["source"], uploadedBy: string | null): PdfSigningCertificate {
  const leaf = new crypto.X509Certificate(chain[0]);
  return {
    id: newId("pdfcert"),
    organizationId: orgId,
    subject: leaf.subject.replace(/\n/g, ", "),
    issuer: leaf.issuer.replace(/\n/g, ", "),
    serialNumber: leaf.serialNumber,
    fingerprint: crypto.createHash("sha256").update(chain[0]).digest("hex"),
    chain: chain.map((c) => c.toString("base64")),
    privateKey: encryptSecret(key.export({ type: "pkcs8", format: "pem" }).toString()),
    notBefore: new Date(leaf.validFrom).toISOString(),
    notAfter: new Date(leaf.validTo).toISOString(),
    source,
    status: "active",
    uploadedBy,
    createdAt: new Date().toISOString(),
    endedAt: null,
    reminderSentAt: null,
  };
}

function endActive(db: Database, orgId: string | null, status: "replaced" | "removed") {
  const current = organizationPdfCertificate(db, orgId);
  if (current) {
    current.status = status;
    current.endedAt = new Date().toISOString();
  }
  return current;
}

export class SigningCertificateError extends Error {}

/**
 * Reads and validates a .p12 and builds the record for an organization, or for the platform when orgId is null.
 * Call it BEFORE mutate(): decrypting the file is slow, and mutate() holds the database-wide write lock. Throws
 * SigningCertificateError with a message for the user.
 */
export function preparePdfCertificate(orgId: string | null, file: Uint8Array, password: string, userId: string | null, now = new Date()) {
  let parsed;
  try {
    parsed = readPkcs12(file, password);
  } catch (e) {
    if (e instanceof Pkcs12Error) throw new SigningCertificateError(e.message);
    throw new SigningCertificateError("The certificate file could not be read.");
  }
  const type = parsed.privateKey.asymmetricKeyType;
  if (type !== "rsa" && type !== "ec") throw new SigningCertificateError("Only RSA and ECDSA certificates can sign PDFs.");
  if (type === "rsa" && (parsed.privateKey.asymmetricKeyDetails?.modulusLength ?? 0) < 2048) throw new SigningCertificateError("RSA keys must be at least 2048 bits.");
  const leaf = new crypto.X509Certificate(parsed.chain[0]);
  if (new Date(leaf.validTo).getTime() <= now.getTime()) throw new SigningCertificateError("This certificate has expired.");
  if (new Date(leaf.validFrom).getTime() > now.getTime() + DAY) throw new SigningCertificateError("This certificate is not valid yet.");
  if (leaf.ca) throw new SigningCertificateError("This is a CA certificate. Upload a document-signing certificate.");
  return record(orgId, parsed.privateKey, parsed.chain, "uploaded", userId);
}

/** Makes a prepared certificate the active one (call inside mutate()). Returns it and the one it replaced, if any. */
export function installPdfCertificate(db: Database, created: PdfSigningCertificate) {
  const replaced = endActive(db, created.organizationId, "replaced");
  db.pdfSigningCertificates = [...(db.pdfSigningCertificates ?? []), created];
  return { created, replaced };
}

/**
 * Stops using the organization's own certificate, so the platform certificate signs its PDFs again. For the
 * platform (orgId null) a generated certificate takes over on the next signature.
 */
export function removePdfCertificate(db: Database, orgId: string | null) {
  return endActive(db, orgId, "removed");
}

// ---------------------------------------------------------------------------------------------- platform signer

/**
 * Whether the active platform certificate can sign as it is: an uploaded one until it expires (its admins are
 * reminded beforehand), a generated one until 30 days before it expires (it is then renewed).
 */
function platformCertificateUsable(c: PdfSigningCertificate | null, now: Date) {
  if (!c) return false;
  const left = new Date(c.notAfter).getTime() - now.getTime();
  return c.source === "uploaded" ? left > 0 : left > REMINDER_DAYS * DAY;
}

/**
 * Makes sure a usable platform certificate exists (call inside mutate()): keeps an uploaded one while it is valid,
 * otherwise generates a self-signed one.
 */
export function ensureGeneratedPlatformCertificate(db: Database, now = new Date()) {
  const current = organizationPdfCertificate(db, null);
  if (current && platformCertificateUsable(current, now)) return current;
  const { certificate, privateKeyPem } = createSelfSignedCertificate({ cn: `${db.settings.platformName} Document Signing`, o: db.settings.platformName }, 5, now);
  endActive(db, null, "replaced");
  const created = record(null, crypto.createPrivateKey(privateKeyPem), [certificate], "generated", null);
  db.pdfSigningCertificates = [...(db.pdfSigningCertificates ?? []), created];
  return created;
}

async function platformSigner(db: Database, now: Date) {
  let platform = organizationPdfCertificate(db, null);
  if (!platformCertificateUsable(platform, now)) platform = await mutate((d) => ensureGeneratedPlatformCertificate(d, now));
  return { key: keyOf(platform!), chain: chainOf(platform!) };
}

// ------------------------------------------------------------------------------------------------- revocation

const crlCache = new Map<string, { at: number; der: Buffer | null }>();

/** Fetches a CRL for the document security store (cached for 6 hours; failures for 10 minutes). */
export async function fetchCrl(url: string): Promise<Buffer | null> {
  const hit = crlCache.get(url);
  if (hit && Date.now() - hit.at < (hit.der ? 6 * 3600_000 : 600_000)) return hit.der;
  let der: Buffer | null = null;
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(5000) });
    const len = Number(res.headers.get("content-length") ?? 0);
    if (res.ok && len <= 5_000_000) {
      const body = Buffer.from(await res.arrayBuffer());
      if (body.length <= 5_000_000 && body[0] === 0x30) der = body;
    }
  } catch {
    der = null;
  }
  if (crlCache.size > 100) crlCache.clear();
  crlCache.set(url, { at: Date.now(), der });
  return der;
}

// ----------------------------------------------------------------------------------------------------- signer

/** True when the organization's own certificate signs its PDFs right now. */
export function usesOwnCertificate(db: Database, org: Organization, now = new Date()) {
  const own = organizationPdfCertificate(db, org.id);
  return Boolean(own && hasFeature(db, org, "pdf_signing") && new Date(own.notAfter).getTime() > now.getTime() && new Date(own.notBefore).getTime() <= now.getTime() + DAY);
}

/** The signer for an organization's certificate PDFs, or null when signing is off. */
export async function pdfSignerFor(org: Organization, now = new Date()): Promise<PdfSigner | null> {
  const db = await getDb();
  if (!pdfSigningEnabled(db)) return null;
  const tsa = tsaUrlOf(db);
  const own = usesOwnCertificate(db, org, now) ? organizationPdfCertificate(db, org.id) : null;
  const { key, chain } = own ? { key: keyOf(own), chain: chainOf(own) } : await platformSigner(db, now);
  const host = (() => {
    try {
      return new URL(appUrl()).host;
    } catch {
      return undefined;
    }
  })();
  return {
    key,
    chain,
    details: { name: org.name, reason: `Certificate issued by ${org.name}`, location: host, contactInfo: org.email || undefined },
    timestamp: tsa ? (hash) => requestTimestamp(hash, tsa) : undefined,
    fetchCrl,
  };
}

// --------------------------------------------------------------------------------------------- expiry reminders

/**
 * Emails, once per certificate and 30 days before it expires (call inside mutate()):
 *   - the admins of each organization whose own signing certificate is about to expire;
 *   - the platform administrators when the uploaded platform certificate is (a generated one is renewed instead).
 * Returns the number of emails queued.
 */
export function queueSigningCertificateReminders(db: Database, now = new Date()) {
  let count = 0;
  for (const cert of db.pdfSigningCertificates ?? []) {
    if (cert.status !== "active" || cert.source !== "uploaded" || cert.reminderSentAt) continue;
    const days = Math.ceil((new Date(cert.notAfter).getTime() - now.getTime()) / DAY);
    if (days > REMINDER_DAYS) continue;
    if (!cert.organizationId) {
      cert.reminderSentAt = now.toISOString();
      if (days <= 0) continue;
      for (const u of db.users.filter((x) => x.status === "active" && x.role === "super_admin")) {
        queueEmail(db, "signing_certificate_expiring", u.email, {
          name: u.name, organization: db.settings.platformName, subject: cert.subject, expiresAt: formatDate(cert.notAfter.slice(0, 10), true),
          days: String(days), link: `${appUrl()}/admin/settings`,
        });
        count++;
      }
      continue;
    }
    const org = db.organizations.find((o) => o.id === cert.organizationId);
    // a certificate the plan no longer uses needs no reminder (one is sent if the plan includes it again in time)
    if (org && !hasFeature(db, org, "pdf_signing")) continue;
    cert.reminderSentAt = now.toISOString();
    if (!org || days <= 0) continue;
    const admins = db.users.filter((u) => u.status === "active" && (
      (u.organizationId === org.id && u.role === "org_admin")
      || (db.memberships ?? []).some((m) => m.userId === u.id && m.organizationId === org.id && m.role === "org_admin" && m.status === "active")));
    for (const u of admins) {
      queueEmail(db, "signing_certificate_expiring", u.email, {
        name: u.name, organization: org.name, subject: cert.subject, expiresAt: formatDate(cert.notAfter.slice(0, 10), true), days: String(days),
        link: `${appUrl()}/app/settings/branding`,
      }, org);
      count++;
    }
  }
  return count;
}

/**
 * Daily job: sends the expiry reminders above and renews the generated platform certificate before it expires (or
 * replaces an uploaded one that has expired).
 */
export async function runSigningCertificateReminders(now = new Date()): Promise<string> {
  return mutate((db) => {
    if (!pdfSigningEnabled(db)) return "PDF signing off";
    const sent = queueSigningCertificateReminders(db, now);
    const platform = organizationPdfCertificate(db, null);
    const notes: string[] = [];
    if (platform && ensureGeneratedPlatformCertificate(db, now).id !== platform.id) notes.push("platform certificate renewed");
    return [`${sent} reminders sent`, ...notes].join(", ");
  });
}

/** Common name of the platform certificate, for the settings pages. */
export function platformSignerName(db: Database) {
  const subject = organizationPdfCertificate(db, null)?.subject ?? "";
  return /(?:^|, )CN=([^,]+)/.exec(subject)?.[1] ?? `${db.settings.platformName} Document Signing`;
}
