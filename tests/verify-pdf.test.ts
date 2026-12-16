import fs from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import type { NextRequest } from "next/server";
import type { Certificate, TemplateDesign } from "@/lib/types";
import { makeDb, makeOrg } from "./fixtures";

process.env.AUTH_SECRET ??= "test-secret-for-verify-pdf-0123456789abcdef";

const FP = "cd".repeat(32);
const issued = {
  id: "c1", certificateNumber: "CERT-2026-ABCD1234", organizationId: "org1", status: "issued", title: "Test", recipientName: "Asha", type: "achievement",
  issuedAt: "2026-01-01", expiresAt: null, issuerName: "X", issuerDesignation: "", createdAt: "2026-01-01T00:00:00Z", issuedTimestamp: null, metadata: {},
  verificationUrl: "https://example.com/v", certificateHash: FP, description: "",
  design: { fontFamily: "sans", signatures: [], canvas: { width: 842, height: 595, background: "#ffffff", elements: [] } } as unknown as TemplateDesign,
} as unknown as Certificate;

/** fingerprints of the certificates the platform signs org1's PDFs with */
const known: string[] = [];
vi.mock("@/lib/db/store", () => ({
  getDb: async () => makeDb({
    organizations: [makeOrg("org1")], certificates: [issued],
    pdfSigningCertificates: known.map((fingerprint, i) => ({ id: `pc${i}`, organizationId: i ? null : "org1", fingerprint, status: i ? "active" : "replaced" })) as never,
  }),
}));
vi.mock("@/lib/security", () => ({ clientInfoFromHeaders: () => ({ ip: "127.0.0.1" }), rateLimit: async () => ({ allowed: true }) }));

const { POST } = await import("@/app/api/verify/pdf/route");
const { renderCertificatePdf } = await import("@/lib/certificate/pdf");
const { PDFDocument, degrees } = await import("pdf-lib");
const { readPkcs12 } = await import("@/lib/pdf-signing/pkcs12");
const { extractSignature } = await import("@/lib/pdf-signing/pades");
const { createSelfSignedCertificate } = await import("@/lib/pdf-signing/x509");
const crypto = await import("node:crypto");

async function check(pdf: Uint8Array) {
  const form = new FormData();
  form.append("file", new File([Buffer.from(pdf)], "c.pdf", { type: "application/pdf" }));
  const res = await POST(new Request("http://localhost/api/verify/pdf", { method: "POST", body: form }) as unknown as NextRequest);
  return res.json();
}

const acme = readPkcs12(fs.readFileSync(path.join(__dirname, "fixtures-pdf-signing", "acme-aes.p12")), "secret123");
known.push(crypto.createHash("sha256").update(acme.chain[0]).digest("hex"));
const signed = async () => Buffer.from(await renderCertificatePdf(issued, makeOrg("org1"), { signer: { key: acme.privateKey, chain: acme.chain, details: { name: "Acme", reason: "Issued" } } }));

describe("POST /api/verify/pdf", () => {
  it("passes a signed, unchanged PDF and names the signer", async () => {
    const body = await check(await signed());
    expect(body).toMatchObject({ match: true, alteredAfterSigning: false, unknownSigner: false, signature: { signed: true, intact: true, signer: "Acme Academy", recognized: true } });
  }, 60_000);

  it("fails a signed PDF that was edited, even though its fingerprint still reads correctly", async () => {
    const pdf = await signed();
    const [, before] = extractSignature(pdf)!.byteRange;
    pdf[Math.floor(before / 2)] ^= 0x01;
    const body = await check(pdf);
    expect(body).toMatchObject({ certificateNumber: "CERT-2026-ABCD1234", match: false, alteredAfterSigning: true, signature: { signed: true, intact: false } });
    expect(body.message).toMatch(/changed after it was signed/);
  }, 60_000);

  it("fails a copy re-signed with someone else's certificate and does not show their claimed name", async () => {
    // an edited copy re-signed with a self-made certificate: its signature is intact and the fingerprint is copied
    const forged = createSelfSignedCertificate({ cn: "Acme University", o: "Acme University" }, 1);
    const pdf = await renderCertificatePdf({ ...issued, recipientName: "Mallory" }, makeOrg("org1"), {
      signer: { key: crypto.createPrivateKey(forged.privateKeyPem), chain: [forged.certificate], details: { name: "Acme University", reason: "Issued" } },
    });
    const body = await check(pdf);
    expect(body).toMatchObject({ match: false, unknownSigner: true, signature: { signed: true, intact: true, signer: null, recognized: false } });
    expect(body.message).toMatch(/does not use/);
  }, 60_000);

  it("fails a signed PDF with content appended after the signature", async () => {
    const pdf = await signed();
    const doc = await PDFDocument.load(pdf);
    const largest = doc.context.largestObjectNumber;
    const root = doc.context.trailerInfo.Root!.toString();
    const startxref = /startxref\s+(\d+)\s+%%EOF\s*$/.exec(pdf.toString("latin1"))![1];
    // an incremental update outside the signed bytes that rewrites the page (here: rotates it)
    const page = doc.getPages()[0];
    page.setRotation(degrees(90));
    const at = pdf.length + 1;
    const obj = `${page.ref.objectNumber} 0 obj\n${page.node.toString()}\nendobj\n`;
    const update = `\n${obj}xref\n${page.ref.objectNumber} 1\n${String(at).padStart(10, "0")} 00000 n \ntrailer\n<< /Size ${largest + 1} /Root ${root} /Prev ${startxref} >>\nstartxref\n${at + obj.length}\n%%EOF\n`;
    const edited = Buffer.concat([pdf, Buffer.from(update, "latin1")]);
    expect((await PDFDocument.load(edited)).getPages()[0].getRotation().angle).toBe(90);
    const body = await check(edited);
    expect(body).toMatchObject({ match: false, alteredAfterSigning: true, signature: { intact: false } });
  }, 60_000);

  it("still checks unsigned PDFs by their fingerprint alone", async () => {
    const body = await check(await renderCertificatePdf(issued, makeOrg("org1")));
    expect(body).toMatchObject({ match: true, alteredAfterSigning: false, signature: { signed: false } });
  }, 60_000);
});
