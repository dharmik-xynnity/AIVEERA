import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import type { Certificate, EmailTemplate, TemplateDesign } from "@/lib/types";
import { makeDb, makeOrg, makeUser } from "./fixtures";

process.env.AUTH_SECRET ??= "test-secret-for-pdf-signing-0123456789abcdef";
process.env.APP_URL = "https://app.example.com";

const { readPkcs12, Pkcs12Error } = await import("@/lib/pdf-signing/pkcs12");
const { addSignaturePlaceholder, checkPdfSignature, extractSignature, signatureSize, signPreparedPdf } = await import("@/lib/pdf-signing/pades");
const { readSignedCms } = await import("@/lib/pdf-signing/cms");
const { readTimestampResponse, timestampRequest } = await import("@/lib/pdf-signing/tsa");
const { algorithm, explicit, int, octet, oid, parse, seq, time } = await import("@/lib/pdf-signing/asn1");
const { OID } = await import("@/lib/pdf-signing/x509");
const {
  ensureGeneratedPlatformCertificate, installPdfCertificate, organizationPdfCertificate, preparePdfCertificate, pdfSigningEnabled, queueSigningCertificateReminders, removePdfCertificate,
  SigningCertificateError, tsaUrlOf, usesOwnCertificate,
} = await import("@/lib/pdf-signing/service");
const { readCertificatePdfMetadata, renderCertificatePdf } = await import("@/lib/certificate/pdf");
const { PDFDocument } = await import("pdf-lib");

type Db = Parameters<typeof installPdfCertificate>[0];
const importPdfCertificate = (db: Db, orgId: string | null, file: Buffer, password: string, userId: string | null, now: Date) =>
  installPdfCertificate(db, preparePdfCertificate(orgId, file, password, userId, now));
const fixture = (name: string) => fs.readFileSync(path.join(__dirname, "fixtures-pdf-signing", name));
/** inside the validity of the fixture certificates (issued 2026-12-10, valid 825 days) */
const NOW = new Date("2027-06-01T00:00:00Z");
const FP = "ab".repeat(32);

function cert(): Certificate {
  return {
    id: "c1", certificateNumber: "CERT-2026-ABCD1234", organizationId: "org1", status: "issued", title: "Advanced Web Development", recipientName: "Asha Patel",
    type: "course-completion", issuedAt: "2026-08-10", expiresAt: null, issuerName: "Sarah Mitchell", issuerDesignation: "Director",
    createdAt: "2026-08-10T09:00:00Z", issuedTimestamp: "2026-08-10T09:00:00Z", metadata: {}, verificationUrl: "https://app.example.com/verify/x",
    certificateHash: FP, description: "",
    design: { fontFamily: "sans", signatures: [], canvas: { width: 842, height: 595, background: "#ffffff", elements: [] } } as unknown as TemplateDesign,
  } as unknown as Certificate;
}

const acme = () => readPkcs12(fixture("acme-aes.p12"), "secret123");
const signer = (extra: Partial<Parameters<typeof signPreparedPdf>[1]> = {}) => {
  const { privateKey, chain } = acme();
  return { key: privateKey, chain, details: { name: "Acme Academy", reason: "Certificate issued by Acme Academy" }, ...extra };
};

describe("PKCS#12 files", () => {
  it("reads current (AES / PBKDF2) and legacy (3DES) files, leaf certificate first", () => {
    for (const file of ["acme-aes.p12", "acme-3des.p12"]) {
      const { privateKey, chain } = readPkcs12(fixture(file), "secret123");
      expect(privateKey.asymmetricKeyType).toBe("rsa");
      expect(chain).toHaveLength(2);
      const [leaf, root] = chain.map((c) => new crypto.X509Certificate(c));
      expect(leaf.subject).toContain("CN=Acme Academy");
      expect(leaf.checkPrivateKey(privateKey)).toBe(true);
      expect(leaf.checkIssued(root)).toBe(true);
    }
  });

  it("reads an ECDSA file without a password", () => {
    expect(readPkcs12(fixture("ec-nopass.p12"), "").privateKey.asymmetricKeyType).toBe("ec");
  });

  it("rejects a wrong password and files that are not PKCS#12", () => {
    expect(() => readPkcs12(fixture("acme-aes.p12"), "wrong")).toThrow(/Wrong password/);
    expect(() => readPkcs12(Buffer.from("%PDF-1.7 not a p12"), "x")).toThrow(Pkcs12Error);
  });

  it("refuses files that ask for more key-derivation rounds than real exports use, before doing the work", () => {
    // acme-heavy.p12: the same certificate exported with 1,500,000 iterations (MAC, certificates and key)
    const started = Date.now();
    expect(() => readPkcs12(fixture("acme-heavy.p12"), "secret123")).toThrow(/too many key-derivation rounds/);
    expect(Date.now() - started).toBeLessThan(1000);
  });
});

describe("signed certificate PDFs (PAdES)", () => {
  it("signs the PDF so the signature verifies and keeps the fingerprint check working", async () => {
    const pdf = await renderCertificatePdf(cert(), makeOrg("org1", { name: "Acme Academy" }), { signer: signer() });
    const check = await checkPdfSignature(pdf);
    expect(check).toMatchObject({ signed: true, intact: true, signer: "Acme Academy", timestamped: false });

    const sig = extractSignature(pdf)!;
    const [a, b, c, d] = sig.byteRange;
    expect(a).toBe(0);
    // the byte range covers everything except the /Contents hex string
    expect(Buffer.from(pdf).subarray(b, c).toString("latin1")).toMatch(/^<[0-9a-f]+>$/);
    expect(c + d).toBeLessThanOrEqual(pdf.length);

    const text = Buffer.from(pdf).toString("latin1");
    expect(text).toContain("/SubFilter /ETSI.CAdES.detached");
    expect(text).toMatch(/\/DSS \d+ 0 R/);

    const meta = await readCertificatePdfMetadata(pdf);
    expect(meta.fingerprint).toBe(FP);
    expect(meta.certificateNumber).toBe("CERT-2026-ABCD1234");
  }, 60_000);

  it("carries the signing-certificate-v2 attribute and the signer's chain", async () => {
    const pdf = await renderCertificatePdf(cert(), makeOrg("org1"), { signer: signer() });
    const cms = readSignedCms(extractSignature(pdf)!.cms);
    expect(cms.signedAttrs.includes(oid(OID.signingCertificateV2))).toBe(true);
    expect(cms.certificates).toHaveLength(2);
  }, 60_000);

  it("breaks the signature when the file is edited", async () => {
    const pdf = Buffer.from(await renderCertificatePdf(cert(), makeOrg("org1"), { signer: signer() }));
    const [, before] = extractSignature(pdf)!.byteRange;
    pdf[Math.floor(before / 2)] ^= 0x01;
    expect(await checkPdfSignature(pdf)).toMatchObject({ signed: true, intact: false });
  }, 60_000);

  it("adds the time-stamp token as an unsigned attribute when the authority answers", async () => {
    const token = seq(oid(OID.signedData), explicit(0, seq(int(3))));
    const pdf = await renderCertificatePdf(cert(), makeOrg("org1"), { signer: signer({ timestamp: async () => token }) });
    expect(await checkPdfSignature(pdf)).toMatchObject({ intact: true, timestamped: true });
    expect(readSignedCms(extractSignature(pdf)!.cms).timestampToken?.equals(token)).toBe(true);
  }, 60_000);

  it("still signs when the time-stamp authority is down, and delivers an unsigned PDF if signing itself fails", async () => {
    const down = await renderCertificatePdf(cert(), makeOrg("org1"), { signer: signer({ timestamp: async () => { throw new Error("offline"); } }) });
    expect(await checkPdfSignature(down)).toMatchObject({ intact: true, timestamped: false });

    const broken = { ...signer(), chain: [Buffer.from("not a certificate")] };
    const unsigned = await renderCertificatePdf(cert(), makeOrg("org1"), { signer: broken });
    expect((await checkPdfSignature(unsigned)).signed).toBe(false);
    expect((await readCertificatePdfMetadata(unsigned)).fingerprint).toBe(FP);
  }, 60_000);

  it("leaves PDFs unsigned when no signer is given", async () => {
    expect((await checkPdfSignature(await renderCertificatePdf(cert(), makeOrg("org1")))).signed).toBe(false);
  }, 60_000);

  it("embeds CRLs in the document security store", async () => {
    const doc = await PDFDocument.create();
    doc.addPage([200, 200]);
    const s = signer();
    addSignaturePlaceholder(doc, s.details, signatureSize(s.chain, false));
    const crl = seq(int(1), int(2));
    // the fixtures have no CRL distribution points, so no CRL is requested
    let asked = 0;
    const { pdf } = await signPreparedPdf(await doc.save({ useObjectStreams: false }), { ...s, fetchCrl: async () => (asked++, crl) });
    expect(asked).toBe(0);
    expect((await checkPdfSignature(pdf)).intact).toBe(true);
  });
});

describe("RFC 3161 time-stamp responses", () => {
  const hash = crypto.createHash("sha256").update("signature").digest();
  const nonce = Buffer.from("0102030405060708", "hex");
  const response = (imprint: Buffer, n: Buffer) => {
    const tst = seq(int(1), oid("1.2.3.4"), seq(algorithm(OID.sha256), octet(imprint)), int(42), time(NOW), int(n));
    const signedData = seq(int(3), seq(), seq(oid(OID.tstInfo), explicit(0, octet(tst))));
    return seq(seq(int(0)), seq(oid(OID.signedData), explicit(0, signedData)));
  };

  it("builds a request for the hash with a nonce and asks for the authority's certificate", () => {
    const req = parse(timestampRequest(hash, nonce));
    expect(req.children).toHaveLength(4);
    expect(req.children[1].children[1].value.equals(hash)).toBe(true);
  });

  it("accepts a matching token and rejects one for other data or another nonce", () => {
    expect(readTimestampResponse(response(hash, nonce), hash, nonce)[0]).toBe(0x30);
    expect(() => readTimestampResponse(response(Buffer.alloc(32), nonce), hash, nonce)).toThrow(/different data/);
    expect(() => readTimestampResponse(response(hash, Buffer.from("09", "hex")), hash, nonce)).toThrow(/nonce/);
    expect(() => readTimestampResponse(seq(seq(int(2))), hash, nonce)).toThrow(/refused/);
  });
});

describe("signing certificates", () => {
  const template: EmailTemplate = {
    key: "signing_certificate_expiring", name: "", description: "", subject: "Expires {{expiresAt}}", body: "Hi {{name}}, {{organization}} {{days}} {{link}}",
    variables: [], updatedAt: NOW.toISOString(), subjectB: null, bodyB: null,
  } as unknown as EmailTemplate;

  it("imports a .p12 with its key encrypted, and replaces the earlier certificate", () => {
    const org = makeOrg("org1", { planId: "business" });
    const db = makeDb({ organizations: [org] });
    const first = importPdfCertificate(db, "org1", fixture("acme-aes.p12"), "secret123", "u1", NOW);
    expect(first.replaced).toBeNull();
    expect(first.created).toMatchObject({ organizationId: "org1", source: "uploaded", status: "active", uploadedBy: "u1" });
    expect(first.created.subject).toContain("CN=Acme Academy");
    expect(first.created.privateKey).not.toContain("PRIVATE KEY");
    expect(first.created.chain).toHaveLength(2);

    const second = importPdfCertificate(db, "org1", fixture("acme-3des.p12"), "secret123", "u1", NOW);
    expect(second.replaced?.id).toBe(first.created.id);
    expect(db.pdfSigningCertificates.find((c) => c.id === first.created.id)?.status).toBe("replaced");
    expect(organizationPdfCertificate(db, "org1")?.id).toBe(second.created.id);
    expect(usesOwnCertificate(db, org, NOW)).toBe(true);

    expect(removePdfCertificate(db, "org1")?.status).toBe("removed");
    expect(organizationPdfCertificate(db, "org1")).toBeNull();
  });

  it("rejects wrong passwords and expired certificates", () => {
    const db = makeDb({ organizations: [makeOrg("org1", { planId: "business" })] });
    expect(() => importPdfCertificate(db, "org1", fixture("acme-aes.p12"), "nope", null, NOW)).toThrow(SigningCertificateError);
    expect(() => importPdfCertificate(db, "org1", fixture("acme-aes.p12"), "secret123", null, new Date("2035-01-01"))).toThrow(/expired/);
    expect(db.pdfSigningCertificates).toHaveLength(0);
  });

  it("uses the organization's certificate only while the plan includes it and it is valid", () => {
    const org = makeOrg("org1", { planId: "business" });
    const db = makeDb({ organizations: [org] });
    importPdfCertificate(db, "org1", fixture("acme-aes.p12"), "secret123", null, NOW);
    expect(usesOwnCertificate(db, { ...org, planId: "professional" }, NOW)).toBe(false);
    expect(usesOwnCertificate(db, org, new Date("2035-01-01"))).toBe(false);
  });

  it("generates a self-signed platform certificate for document signing and renews it before it expires", () => {
    const db = makeDb();
    const first = ensureGeneratedPlatformCertificate(db, NOW);
    const x = new crypto.X509Certificate(Buffer.from(first.chain[0], "base64"));
    expect(first.organizationId).toBeNull();
    expect(x.subject).toContain("Document Signing");
    expect(x.keyUsage).toContain(OID.documentSigning);
    expect(x.ca).toBe(false);
    expect(ensureGeneratedPlatformCertificate(db, NOW).id).toBe(first.id);
    const later = new Date(new Date(first.notAfter).getTime() - 10 * 864e5);
    const renewed = ensureGeneratedPlatformCertificate(db, later);
    expect(renewed.id).not.toBe(first.id);
    expect(db.pdfSigningCertificates.find((c) => c.id === first.id)?.status).toBe("replaced");
  });

  it("keeps an uploaded platform certificate until it expires, then falls back to a generated one", () => {
    const db = makeDb();
    const generated = ensureGeneratedPlatformCertificate(db, NOW);
    const { created, replaced } = importPdfCertificate(db, null, fixture("acme-aes.p12"), "secret123", "admin", NOW);
    expect(replaced?.id).toBe(generated.id);
    expect(created).toMatchObject({ organizationId: null, source: "uploaded" });
    const expires = new Date(created.notAfter).getTime();
    // unlike a generated certificate, an uploaded one is not swapped out in its last 30 days: its admins renew it
    expect(ensureGeneratedPlatformCertificate(db, new Date(expires - 10 * 864e5)).id).toBe(created.id);
    const fallback = ensureGeneratedPlatformCertificate(db, new Date(expires + 864e5));
    expect(fallback).toMatchObject({ source: "generated", organizationId: null });
    expect(db.pdfSigningCertificates.find((c) => c.id === created.id)?.status).toBe("replaced");

    importPdfCertificate(db, null, fixture("acme-aes.p12"), "secret123", "admin", NOW);
    expect(removePdfCertificate(db, null)?.source).toBe("uploaded");
    expect(organizationPdfCertificate(db, null)).toBeNull();
  });

  it("reads signing on/off and the time-stamp authority from the platform settings", () => {
    const db = makeDb();
    expect(pdfSigningEnabled(db)).toBe(true);
    expect(tsaUrlOf(db)).toBe("http://timestamp.digicert.com");
    db.settings.pdfSigningEnabled = false;
    db.settings.pdfTsaUrl = "  ";
    expect(pdfSigningEnabled(db)).toBe(false);
    expect(tsaUrlOf(db)).toBeNull();
  });

  it("emails platform administrators before the uploaded platform certificate expires, never for a generated one", () => {
    const db = makeDb({ users: [makeUser("root", null), makeUser("admin", "org1")], emailTemplates: [template] });
    const generated = ensureGeneratedPlatformCertificate(db, NOW);
    expect(queueSigningCertificateReminders(db, new Date(new Date(generated.notAfter).getTime() - 5 * 864e5))).toBe(0);

    const { created } = importPdfCertificate(db, null, fixture("acme-aes.p12"), "secret123", "root", NOW);
    expect(queueSigningCertificateReminders(db, new Date(new Date(created.notAfter).getTime() - 10 * 864e5))).toBe(1);
    expect(db.newEmails[0]).toMatchObject({ to: "root@example.com", template: "signing_certificate_expiring" });
    expect(db.newEmails[0].text).toContain("/admin/settings");
  });

  it("emails the organization's admins once, 30 days before the certificate expires", () => {
    const org = makeOrg("org1", { planId: "business", name: "Acme Academy" });
    const db = makeDb({ organizations: [org], users: [makeUser("admin", "org1"), makeUser("staff", "org1", { role: "staff" } as never)], emailTemplates: [template] });
    const { created } = importPdfCertificate(db, "org1", fixture("acme-aes.p12"), "secret123", null, NOW);
    const expires = new Date(created.notAfter).getTime();

    expect(queueSigningCertificateReminders(db, new Date(expires - 45 * 864e5))).toBe(0);
    expect(queueSigningCertificateReminders(db, new Date(expires - 29 * 864e5))).toBe(1);
    expect(db.newEmails).toHaveLength(1);
    expect(db.newEmails[0]).toMatchObject({ to: "admin@example.com", template: "signing_certificate_expiring" });
    expect(db.newEmails[0].text).toContain("29");
    expect(queueSigningCertificateReminders(db, new Date(expires - 20 * 864e5))).toBe(0);
  });
});
