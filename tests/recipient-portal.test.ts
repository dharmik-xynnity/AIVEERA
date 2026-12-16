import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { buildRecipientExport, certificatesForEmails, checkClaim, checkHandle, publicProfileCertificates, suggestHandle, type RecipientAccount } from "@/lib/recipient-portal/core";
import { localizedEmail } from "@/lib/i18n/emails";
import { linkedInAddToProfileUrl } from "@/lib/certificate/share";
import type { Certificate } from "@/lib/types";
import { makeCertificate, makeDb, makeOrg } from "./fixtures";

function cert(id: string, orgId: string, email: string | null, extra: Partial<Certificate> = {}): Certificate {
  return {
    ...makeCertificate(id, orgId, `CERT-2026-${id.toUpperCase().padEnd(8, "0").slice(0, 8)}`),
    recipientEmail: email, recipientName: "Asha Patel", title: `Course ${id}`, issuedAt: "2026-03-01", expiresAt: null,
    createdAt: "2026-03-01T00:00:00.000Z", verificationUrl: `https://example.test/verify/${id}`, ...extra,
  } as Certificate;
}

const account: RecipientAccount = {
  id: "rac_1", displayName: "Asha", primaryEmail: "asha@example.com", handle: "asha", profilePublic: true, sessionVersion: 1,
  locale: null, lastLoginAt: null, createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z",
};

describe("recipient portal", () => {
  const db = makeDb({
    organizations: [makeOrg("a"), makeOrg("b")],
    certificates: [
      cert("c1", "a", "Asha@Example.com", { issuedAt: "2026-01-10" }),
      cert("c2", "b", "asha.work@example.com", { issuedAt: "2026-05-10" }),
      cert("c3", "a", "asha@example.com", { status: "draft" }),
      cert("c4", "a", "someone@example.com"),
      cert("c5", "b", "asha@example.com", { status: "replaced", replacedById: "c6", issuedAt: "2025-01-01" }),
      cert("c6", "b", "asha@example.com", { replacesId: "c5", issuedAt: "2026-02-01" }),
      cert("c7", "a", "asha@example.com", { status: "revoked", issuedAt: "2025-06-01" }),
      cert("c8", "a", "asha@example.com", { expiresAt: "2020-01-01", issuedAt: "2019-01-01" }),
    ],
  });

  it("collects every non-draft certificate issued to the account's emails across organizations, newest first", () => {
    const list = certificatesForEmails(db, ["asha@example.com", "ASHA.WORK@example.com"]);
    expect(list.map((i) => i.certificate.id)).toEqual(["c2", "c6", "c1", "c7", "c5", "c8"]);
    expect(new Set(list.map((i) => i.organization.id))).toEqual(new Set(["a", "b"]));
    expect(certificatesForEmails(db, [])).toEqual([]);
  });

  it("shows status and links the replacement", () => {
    const list = certificatesForEmails(db, ["asha@example.com"]);
    const replaced = list.find((i) => i.certificate.id === "c5")!;
    expect(replaced.status).toBe("replaced");
    expect(replaced.replacement?.certificateNumber).toBe(db.certificates.find((c) => c.id === "c6")!.certificateNumber);
    expect(list.find((i) => i.certificate.id === "c7")!.status).toBe("revoked");
    expect(list.find((i) => i.certificate.id === "c8")!.status).toBe("expired");
  });

  it("public profile lists only valid or expired certificates the recipient did not hide", () => {
    const list = certificatesForEmails(db, ["asha@example.com", "asha.work@example.com"], ["c2"]);
    expect(publicProfileCertificates(list).map((i) => i.certificate.id).sort()).toEqual(["c1", "c6", "c8"]);
  });

  it("validates profile handles", () => {
    expect(checkHandle(" Asha-Patel ")).toEqual({ handle: "asha-patel" });
    expect(checkHandle("ab")).toHaveProperty("error");
    expect(checkHandle("-asha")).toHaveProperty("error");
    expect(checkHandle("asha--patel")).toHaveProperty("error");
    expect(checkHandle("asha_patel")).toHaveProperty("error");
    expect(checkHandle("admin")).toHaveProperty("error");
    expect(checkHandle("a".repeat(33))).toHaveProperty("error");
    expect(suggestHandle("Ásha Patel")).toBe("asha-patel");
    expect(checkHandle(suggestHandle("x@example.com"))).toHaveProperty("handle");
  });

  it("exports the account, its addresses and certificates", () => {
    const list = certificatesForEmails(db, ["asha@example.com"], ["c1"]);
    const data = buildRecipientExport(account, [{ id: "e1", accountId: "rac_1", email: "asha@example.com", verifiedAt: "2026-01-01T00:00:00.000Z" }], list, "2026-12-14T00:00:00.000Z");
    expect(data.account.primaryEmail).toBe("asha@example.com");
    expect(data.emails).toEqual([{ email: "asha@example.com", verifiedAt: "2026-01-01T00:00:00.000Z" }]);
    expect(data.certificates).toHaveLength(list.length);
    expect(data.certificates.find((c) => c.certificateNumber === list.find((i) => i.certificate.id === "c1")!.certificate.certificateNumber)?.hiddenFromProfile).toBe(true);
    expect(JSON.stringify(data)).not.toContain("sessionVersion");
  });

  it("only the signed-in account that asked can confirm a claim, and a merge needs consent", () => {
    const base = { requesterId: "rac_attacker", ownerAccountId: "rac_victim", mergeConsent: true };
    // the victim opens the link the attacker requested for the victim's address: refused, signed in or not
    expect(checkClaim({ ...base, sessionAccountId: null })).toEqual({ ok: false, reason: "sign_in" });
    expect(checkClaim({ ...base, sessionAccountId: "rac_victim" })).toEqual({ ok: false, reason: "wrong_account" });
    // the requester confirms their own address
    expect(checkClaim({ requesterId: "rac_1", sessionAccountId: "rac_1", ownerAccountId: null, mergeConsent: false })).toEqual({ ok: true, merge: false });
    expect(checkClaim({ requesterId: "rac_1", sessionAccountId: "rac_1", ownerAccountId: "rac_1", mergeConsent: false })).toEqual({ ok: true, merge: false });
    // merging another account needs the box ticked
    expect(checkClaim({ requesterId: "rac_1", sessionAccountId: "rac_1", ownerAccountId: "rac_2", mergeConsent: false })).toEqual({ ok: false, reason: "consent" });
    expect(checkClaim({ requesterId: "rac_1", sessionAccountId: "rac_1", ownerAccountId: "rac_2", mergeConsent: true })).toEqual({ ok: true, merge: true });
  });

  it("builds the LinkedIn add-to-profile link", () => {
    const url = new URL(linkedInAddToProfileUrl({ title: "Course", organization: "Org", issuedAt: "2026-03-01", verificationUrl: "https://x.test/v", certificateNumber: "CERT-2026-ABCD1234" }));
    expect(url.searchParams.get("issueMonth")).toBe("3");
    expect(url.searchParams.get("certId")).toBe("CERT-2026-ABCD1234");
  });

  it("sends the portal emails in the reader's language while the templates are as the migration created them", () => {
    const sql = fs.readFileSync(path.join(__dirname, "..", "db", "postgres", "028_recipient_accounts.sql"), "utf8").replace(/\r\n/g, "\n");
    for (const key of ["recipient_magic_link", "recipient_email_claim"]) {
      const m = new RegExp(`'${key}',\\s*'[^']*',\\s*'[^']*',\\s*'([^']*)',\\s*'([^']*)'`).exec(sql)!;
      const tpl = { key, name: key, description: "", subject: m[1], body: m[2], variables: [], updatedAt: "" };
      for (const locale of ["es", "fr", "hi", "gu"] as const) {
        const local = localizedEmail(tpl, locale);
        expect(local, `${key} ${locale}`).not.toBeNull();
        for (const v of local!.body.match(/\{\{\w+\}\}/g) ?? []) expect(tpl.body + tpl.subject).toContain(v);
      }
    }
  });
});
