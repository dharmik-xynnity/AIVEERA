import crypto from "node:crypto";
import zlib from "node:zlib";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { createLocalJWKSet, decodeProtectedHeader, jwtVerify } from "jose";
import type { Certificate } from "@/lib/types";
import { makeDb, makeOrg } from "./fixtures";

process.env.AUTH_SECRET ??= "test-secret-for-open-badges-0123456789abcdef";
process.env.APP_URL = "https://app.example.com";

const { didDocument, didWebFor, ensureSigningKey, issuerDid, rotateSigningKey } = await import("@/lib/credentials/keys");
const { buildOpenBadgeCredential, identityHash, signCredentialJwt, achievementType } = await import("@/lib/credentials/open-badge");
const { bitIsSet, buildStatusListCredential, decodeBitstring, encodeBitstring, signedStatusList } = await import("@/lib/credentials/status-list");
const { bakePng, readBakedPng } = await import("@/lib/credentials/bake");
const { issueCredentialIfEnabled, signCredentialTx } = await import("@/lib/credentials/service");
const { jwks } = await import("@/lib/credentials/publish");

function cert(id: string, extra: Partial<Certificate> = {}): Certificate {
  return {
    id, certificateNumber: `CERT-2026-${id.toUpperCase().padEnd(8, "0").slice(0, 8)}`, organizationId: "org1", templateId: "tpl1", recipientId: "rec1",
    recipientName: "Asha Patel", recipientEmail: "Asha@Example.com", recipientExternalId: null, title: "Advanced Web Development",
    description: "Awarded for completing the Advanced Web Development programme.", type: "course-completion", courseName: "Advanced Web Development",
    courseDuration: "12 weeks", grade: "A", credentialLevel: "Professional", metadata: {}, issuerName: "Sarah Mitchell", issuerDesignation: "Director",
    issuedAt: "2026-08-10", expiresAt: "2028-08-10", status: "issued", design: {} as Certificate["design"], certificateHash: "f".repeat(64), signature: "s",
    verificationUrl: "https://app.example.com/verify/x", replacedById: null, replacesId: null, revokedAt: null, revocationReason: null, revocationPublic: true,
    suspendedReason: null, verificationCount: 0, lastVerifiedAt: null, emailSentAt: null, remindersSent: [], batchId: null, createdBy: "u1", issuedBy: "u1",
    issuedTimestamp: "2026-08-10T09:00:00.000Z", statusListIndex: null, createdAt: "2026-08-10T09:00:00.000Z", updatedAt: "2026-08-10T09:00:00.000Z",
    ...extra,
  };
}

/** A tiny valid 1×1 PNG. */
const PNG = Uint8Array.from(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64"));

describe("Open Badges 3.0 credentials", () => {
  const org = makeOrg("org1", { planId: "business", name: "Acme Academy", website: "https://acme.example" });
  let db = makeDb({ organizations: [org] });
  beforeAll(() => {
    db = makeDb({ organizations: [org] });
  });

  it("uses a did:web issuer on the app domain, encoding ports", () => {
    expect(issuerDid(org)).toBe("did:web:app.example.com:issuers:org1");
    expect(didWebFor("http://localhost:3000")).toBe("did:web:localhost%3A3000");
  });

  it("builds an OpenBadgeCredential with the OB 3.0 required properties", () => {
    const c = buildOpenBadgeCredential(cert("a1"), org, { statusListIndex: 7, salt: "pepper" });
    expect(c["@context"]).toEqual(["https://www.w3.org/ns/credentials/v2", "https://purl.imsglobal.org/spec/ob/v3p0/context-3.0.3.json"]);
    expect(c.type).toEqual(["VerifiableCredential", "OpenBadgeCredential"]);
    expect(c.issuer).toMatchObject({ id: "did:web:app.example.com:issuers:org1", type: ["Profile"], name: "Acme Academy", url: "https://acme.example" });
    expect(c.validFrom).toBe("2026-08-10T00:00:00Z");
    expect(c.validUntil).toBe("2028-08-10T23:59:59Z");
    const a = c.credentialSubject.achievement;
    expect(a.type).toEqual(["Achievement"]);
    expect(a.id).toMatch(/^https:\/\//);
    expect(a.name && a.description && a.criteria.narrative).toBeTruthy();
    expect(a.achievementType).toBe("CertificateOfCompletion");
    expect(c.credentialSubject.type).toEqual(["AchievementSubject"]);
    expect(c.credentialSubject.id).toMatch(/^urn:uuid:[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    // the email is never in the credential, only its salted hash (lower-cased)
    expect(JSON.stringify(c)).not.toContain("Example.com");
    expect(c.credentialSubject.identifier[0]).toEqual({
      type: "IdentityObject", identityType: "emailAddress", hashed: true, salt: "pepper",
      identityHash: `sha256$${crypto.createHash("sha256").update("asha@example.compepper").digest("hex")}`,
    });
    expect(c.credentialStatus).toEqual({
      id: "https://app.example.com/api/v1/status-lists/org1#7", type: "BitstringStatusListEntry", statusPurpose: "revocation",
      statusListIndex: "7", statusListCredential: "https://app.example.com/api/v1/status-lists/org1",
    });
    expect(identityHash("x", "y")).toMatch(/^sha256\$[0-9a-f]{64}$/);
    expect(achievementType("unknown-category")).toBe("Certificate");
  });

  it("signs a VC-JWT that verifies with the published JWKS alone, with the OB 3.0 claims", async () => {
    const key = ensureSigningKey(db, org.id);
    const credential = buildOpenBadgeCredential(cert("a2"), org, { statusListIndex: 0 });
    const jwt = signCredentialJwt(credential, key);
    expect(decodeProtectedHeader(jwt)).toEqual({ alg: "EdDSA", kid: `did:web:app.example.com:issuers:org1#${key.id}`, typ: "JWT" });
    const set = jwks(db, [org]);
    expect(JSON.stringify(set)).not.toContain("\"d\"");
    const { payload } = await jwtVerify(jwt, createLocalJWKSet(set as never), { currentDate: new Date("2027-01-01T00:00:00Z") });
    expect(payload.iss).toBe(credential.issuer.id);
    expect(payload.sub).toBe(credential.credentialSubject.id);
    expect(payload.jti).toBe(credential.id);
    expect(payload.nbf).toBe(Date.parse("2026-08-10T00:00:00Z") / 1000);
    expect(payload.exp).toBe(Date.parse("2028-08-10T23:59:59Z") / 1000);
    expect(payload.credentialSubject).toEqual(credential.credentialSubject);
    // tampering breaks the signature
    const [h, , s] = jwt.split(".");
    const forged = Buffer.from(JSON.stringify({ ...payload, name: "Forged" })).toString("base64url");
    await expect(jwtVerify(`${h}.${forged}.${s}`, createLocalJWKSet(set as never), { currentDate: new Date("2027-01-01T00:00:00Z") })).rejects.toThrow();
  });

  it("stores the private key encrypted and keeps retired keys published after rotation", async () => {
    const before = ensureSigningKey(db, org.id);
    expect(before.privateKey.startsWith("v1.")).toBe(true);
    expect(before.privateKey).not.toContain("PRIVATE KEY");
    const oldJwt = signCredentialJwt(buildOpenBadgeCredential(cert("a3"), org, { statusListIndex: 1 }), before);
    const { retired, created } = rotateSigningKey(db, org.id);
    expect(retired?.id).toBe(before.id);
    expect(retired?.status).toBe("retired");
    expect(ensureSigningKey(db, org.id).id).toBe(created.id);
    const did = issuerDid(org);
    const doc = didDocument(did, db.signingKeys);
    expect(doc.assertionMethod).toEqual([`${did}#${before.id}`, `${did}#${created.id}`]);
    await expect(jwtVerify(oldJwt, createLocalJWKSet(jwks(db, [org]) as never), { currentDate: new Date("2027-01-01T00:00:00Z") })).resolves.toBeTruthy();
  });

  it("never blocks issuing when the credential cannot be signed", () => {
    const d = makeDb({ organizations: [org] });
    const good = ensureSigningKey(makeDb({ organizations: [org] }), org.id);
    d.signingKeys.push({ ...good, privateKey: "not-a-valid-encrypted-key" });
    const c = cert("f1");
    d.certificates.push(c);
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      expect(() => issueCredentialIfEnabled(d, c, org)).not.toThrow();
      expect(issueCredentialIfEnabled(d, c, org)).toBeNull();
      expect(d.sql).toHaveLength(0);
      expect(log).toHaveBeenCalled();
      // the lazy path still reports the problem to its caller
      expect(() => signCredentialTx(d, c, org)).toThrow();
    } finally {
      log.mockRestore();
    }
  });

  it("signs credentials at issue only on plans with open_badges, assigning unique status-list indexes", () => {
    const d = makeDb({ organizations: [org, makeOrg("org2", { planId: "professional" })] });
    const c1 = cert("b1"), c2 = cert("b2"), c3 = cert("b3", { organizationId: "org2" });
    d.certificates.push(c1, c2, c3);
    expect(issueCredentialIfEnabled(d, c1, org)?.credential.credentialStatus.statusListIndex).toBe("0");
    expect(issueCredentialIfEnabled(d, c2, org)?.credential.credentialStatus.statusListIndex).toBe("1");
    expect(issueCredentialIfEnabled(d, c3, d.organizations[1])).toBeNull();
    expect([c1.statusListIndex, c2.statusListIndex, c3.statusListIndex]).toEqual([0, 1, null]);
    expect(d.sql).toHaveLength(2);
    expect(d.sql[0].text).toContain("INSERT INTO certificate_credentials");
    // a later change continues after the highest index
    d.sql = [];
    const c4 = cert("b4");
    d.certificates.push(c4);
    signCredentialTx(d, c4, org);
    expect(c4.statusListIndex).toBe(2);
    // re-signing keeps the index
    signCredentialTx(d, c1, org);
    expect(c1.statusListIndex).toBe(0);
    expect(() => signCredentialTx(d, cert("b5", { status: "draft", certificateHash: null }), org)).toThrow();
  });

  it("publishes revocation in a signed Bitstring Status List", async () => {
    const d = makeDb({ organizations: [org] });
    const live = cert("c1", { statusListIndex: 0 });
    const revoked = cert("c2", { statusListIndex: 5, status: "revoked" });
    const replaced = cert("c3", { statusListIndex: 9, status: "replaced" });
    const suspended = cert("c4", { statusListIndex: 3, status: "suspended" });
    d.certificates.push(live, revoked, replaced, suspended);
    expect(signedStatusList(d, org)).toBeNull(); // no key yet
    ensureSigningKey(d, org.id);
    const list = buildStatusListCredential(d, org);
    expect(list.type).toEqual(["VerifiableCredential", "BitstringStatusListCredential"]);
    expect(list.credentialSubject).toMatchObject({ type: "BitstringStatusList", statusPurpose: "revocation" });
    const bits = decodeBitstring(list.credentialSubject.encodedList);
    expect(bits.length).toBe(16384);
    expect([0, 3, 5, 9].map((i) => bitIsSet(bits, i))).toEqual([false, false, true, true]);
    const signed = signedStatusList(d, org)!;
    const { payload } = await jwtVerify(signed.jwt, createLocalJWKSet(jwks(d, [org]) as never));
    expect(payload.iss).toBe(issuerDid(org));
    expect(payload.credentialSubject).toEqual(list.credentialSubject);
  });

  it("encodes bitstrings MSB-first and grows past the 16 KB minimum", () => {
    const raw = zlib.gunzipSync(Buffer.from(encodeBitstring([0, 9], 16).slice(1), "base64url"));
    expect([...raw]).toEqual([0b10000000, 0b01000000]);
    expect(decodeBitstring(encodeBitstring([200_000])).length).toBe(25_001);
  });

  it("bakes the VC-JWT into a PNG iTXt chunk and reads it back", () => {
    const baked = bakePng(PNG, "eyJ.header.sig");
    expect(readBakedPng(baked)).toBe("eyJ.header.sig");
    expect(readBakedPng(PNG)).toBeNull();
    const rebaked = bakePng(baked, "second");
    expect(readBakedPng(rebaked)).toBe("second");
    expect(rebaked.length).toBe(baked.length - "eyJ.header.sig".length + "second".length);
    // the iTXt chunk sits before IEND and the file still ends with IEND
    expect(Buffer.from(rebaked.subarray(-8, -4)).toString("latin1")).toBe("IEND");
    expect(Buffer.from(rebaked).includes(Buffer.from("iTXtopenbadgecredential\0\0\0\0\0", "latin1"))).toBe(true);
    expect(() => bakePng(new Uint8Array([1, 2, 3]), "x")).toThrow("Not a PNG");
  });
});
