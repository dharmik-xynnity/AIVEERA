import crypto from "node:crypto";
import { algorithm, bitString, bool, child, explicit, int, octet, oid, parse, printable, readOid, seq, set, time, utf8, type Asn1 } from "./asn1";

export const OID = {
  data: "1.2.840.113549.1.7.1",
  signedData: "1.2.840.113549.1.7.2",
  encryptedData: "1.2.840.113549.1.7.6",
  contentType: "1.2.840.113549.1.9.3",
  messageDigest: "1.2.840.113549.1.9.4",
  signingCertificateV2: "1.2.840.113549.1.9.16.2.47",
  timeStampToken: "1.2.840.113549.1.9.16.2.14",
  tstInfo: "1.2.840.113549.1.9.16.1.4",
  sha1: "1.3.14.3.2.26",
  sha256: "2.16.840.1.101.3.4.2.1",
  sha384: "2.16.840.1.101.3.4.2.2",
  sha512: "2.16.840.1.101.3.4.2.3",
  rsaEncryption: "1.2.840.113549.1.1.1",
  sha256WithRSA: "1.2.840.113549.1.1.11",
  ecdsaWithSHA256: "1.2.840.10045.4.3.2",
  commonName: "2.5.4.3",
  organization: "2.5.4.10",
  country: "2.5.4.6",
  basicConstraints: "2.5.29.19",
  keyUsage: "2.5.29.15",
  extKeyUsage: "2.5.29.37",
  subjectKeyIdentifier: "2.5.29.14",
  crlDistributionPoints: "2.5.29.31",
  /** Microsoft "Document Signing" extended key usage, accepted by Adobe */
  documentSigning: "1.3.6.1.4.1.311.10.3.12",
  emailProtection: "1.3.6.1.5.5.7.3.4",
} as const;

/** The parts of a certificate the signing code needs, read from its DER. */
export interface CertInfo {
  der: Buffer;
  /** issuer Name, as encoded in the certificate */
  issuer: Buffer;
  /** serial number INTEGER, as encoded in the certificate */
  serial: Buffer;
  extensions: Map<string, Buffer>;
}

export function certInfo(der: Buffer): CertInfo {
  const cert = parse(der);
  const tbs = child(cert, 0, "tbsCertificate");
  const hasVersion = tbs.children[0]?.cls === "context" && tbs.children[0].tagNo === 0;
  const at = (i: number) => child(tbs, hasVersion ? i + 1 : i, "certificate field");
  const extensions = new Map<string, Buffer>();
  const extWrapper = tbs.children.find((c) => c.cls === "context" && c.tagNo === 3);
  for (const ext of extWrapper?.children[0]?.children ?? []) {
    const value = ext.children[ext.children.length - 1];
    extensions.set(readOid(ext.children[0]), value.value);
  }
  return { der: cert.raw, issuer: at(2).raw, serial: at(0).raw, extensions };
}

/** HTTP(S) URLs of the CRL distribution points of a certificate. */
export function crlUrls(info: CertInfo): string[] {
  const ext = info.extensions.get(OID.crlDistributionPoints);
  if (!ext) return [];
  const urls: string[] = [];
  const walk = (n: Asn1) => {
    // GeneralName uniformResourceIdentifier is [6] IMPLICIT IA5String
    if (n.cls === "context" && n.tagNo === 6 && !n.constructed) {
      const s = n.value.toString("latin1");
      if (/^https?:\/\//i.test(s)) urls.push(s);
    }
    n.children.forEach(walk);
  };
  walk(parse(ext));
  return urls;
}

export const toPem = (der: Buffer) => `-----BEGIN CERTIFICATE-----\n${der.toString("base64").replace(/.{64}/g, "$&\n").replace(/\n$/, "")}\n-----END CERTIFICATE-----\n`;

function name(fields: { cn: string; o?: string; c?: string }) {
  const rdn = (type: string, value: Buffer) => set(seq(oid(type), value));
  return seq(
    ...(fields.c ? [rdn(OID.country, printable(fields.c))] : []),
    ...(fields.o ? [rdn(OID.organization, utf8(fields.o))] : []),
    rdn(OID.commonName, utf8(fields.cn)),
  );
}

/**
 * Creates a self-signed RSA document-signing certificate (the platform's default signer when no certificate is
 * configured). Readers show the signature as intact but the signer as "unknown" until the certificate is trusted;
 * production deployments configure a certificate from a CA on the Adobe Approved Trust List instead.
 */
export function createSelfSignedCertificate(subject: { cn: string; o?: string; c?: string }, years = 5, now = new Date()) {
  const { publicKey, privateKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
  const spki = publicKey.export({ type: "spki", format: "der" });
  const keyId = crypto.createHash("sha1").update(spki).digest();
  const notBefore = new Date(now.getTime() - 60_000);
  const notAfter = new Date(now);
  notAfter.setUTCFullYear(notAfter.getUTCFullYear() + years);
  const ext = (id: string, critical: boolean, value: Buffer) => seq(oid(id), ...(critical ? [bool(true)] : []), octet(value));
  const tbs = seq(
    explicit(0, int(2)),
    int(Buffer.concat([Buffer.from([0x01]), crypto.randomBytes(15)])),
    algorithm(OID.sha256WithRSA),
    name(subject),
    seq(time(notBefore), time(notAfter)),
    name(subject),
    spki,
    explicit(3, seq(
      ext(OID.basicConstraints, true, seq()),
      ext(OID.keyUsage, true, bitString(Buffer.from([0xc0]), 6)), // digitalSignature, nonRepudiation
      ext(OID.extKeyUsage, false, seq(oid(OID.documentSigning), oid(OID.emailProtection))),
      ext(OID.subjectKeyIdentifier, false, octet(keyId)),
    )),
  );
  const signature = crypto.sign("sha256", tbs, privateKey);
  const der = seq(tbs, algorithm(OID.sha256WithRSA), bitString(signature));
  return { certificate: der, privateKeyPem: privateKey.export({ type: "pkcs8", format: "pem" }).toString() };
}

/** Orders certificates leaf first: the one matching the private key, then each issuer in turn. */
export function orderChain(certs: Buffer[], key: crypto.KeyObject): Buffer[] {
  const all = certs.map((der) => ({ der, x: new crypto.X509Certificate(der) }));
  const leaf = all.find((c) => c.x.checkPrivateKey(key));
  if (!leaf) throw new Error("The file has no certificate that matches its private key.");
  const chain = [leaf];
  let current = leaf;
  while (chain.length < 10) {
    const next = all.find((c) => !chain.includes(c) && current.x.checkIssued(c.x) && current.x.verify(c.x.publicKey));
    if (!next) break;
    chain.push(next);
    current = next;
  }
  return chain.map((c) => c.der);
}
