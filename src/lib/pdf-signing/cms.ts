import crypto from "node:crypto";
import { algorithm, child, contentOf, explicit, int, octet, oid, parse, readOid, seq, set, tlv } from "./asn1";
import { OID, certInfo } from "./x509";

/**
 * CMS SignedData for PDF signatures (CAdES-BES / PAdES baseline, RFC 5652): a detached SHA-256 signature over the
 * PDF byte ranges, with the ESS signing-certificate-v2 attribute and, when a time-stamp authority answers, an
 * RFC 3161 signature time-stamp as an unsigned attribute.
 */

export interface CmsSigner {
  key: crypto.KeyObject;
  /** certificates (DER), leaf first */
  chain: Buffer[];
}

function signatureAlgorithm(key: crypto.KeyObject) {
  if (key.asymmetricKeyType === "rsa") return algorithm(OID.rsaEncryption);
  if (key.asymmetricKeyType === "ec") return algorithm(OID.ecdsaWithSHA256, null);
  throw new Error(`Unsupported signing key type: ${key.asymmetricKeyType}`);
}

const attribute = (type: string, ...values: Buffer[]) => seq(oid(type), set(...values));

/** SigningCertificateV2 with the leaf's SHA-256 hash and issuer/serial (RFC 5035), as PAdES requires. */
function signingCertificateV2(leaf: Buffer) {
  const info = certInfo(leaf);
  const hash = crypto.createHash("sha256").update(leaf).digest();
  // ESSCertIDv2: hashAlgorithm (sha256 is the DEFAULT, so omitted), certHash, issuerSerial { GeneralNames [4] directoryName, serial }
  const issuerSerial = seq(seq(explicit(4, info.issuer)), info.serial);
  return seq(seq(seq(octet(hash), issuerSerial)));
}

export interface SignOptions {
  /** gets an RFC 3161 time-stamp token (DER ContentInfo) for the given SHA-256 hash, or null */
  timestamp?: (sha256: Buffer) => Promise<Buffer | null>;
}

export interface SignedCms {
  der: Buffer;
  timestamped: boolean;
  /** the time-stamp token, when one was added (its certificates go into the document security store) */
  timestampToken: Buffer | null;
}

export async function signDetached(digest: Buffer, signer: CmsSigner, options: SignOptions = {}): Promise<SignedCms> {
  const leaf = signer.chain[0];
  const info = certInfo(leaf);
  const signedAttrs = set(
    attribute(OID.contentType, oid(OID.data)),
    attribute(OID.messageDigest, octet(digest)),
    attribute(OID.signingCertificateV2, signingCertificateV2(leaf)),
  );
  // the signature covers the attributes encoded as a SET; in SignerInfo they are tagged [0] IMPLICIT
  const signature = crypto.sign("sha256", signedAttrs, signer.key.asymmetricKeyType === "ec" ? { key: signer.key, dsaEncoding: "der" } : signer.key);

  let token: Buffer | null = null;
  if (options.timestamp) {
    try {
      token = await options.timestamp(crypto.createHash("sha256").update(signature).digest());
    } catch (error) {
      console.warn("[pdf-signing] time-stamp failed:", (error as Error).message);
    }
  }

  const signerInfo = seq(
    int(1),
    seq(info.issuer, info.serial),
    algorithm(OID.sha256),
    tlv(0xa0, contentOf(signedAttrs)),
    signatureAlgorithm(signer.key),
    octet(signature),
    ...(token ? [tlv(0xa1, attribute(OID.timeStampToken, token))] : []),
  );
  const signedData = seq(
    int(1),
    set(algorithm(OID.sha256)),
    seq(oid(OID.data)),
    tlv(0xa0, Buffer.concat(signer.chain)),
    set(signerInfo),
  );
  return { der: seq(oid(OID.signedData), explicit(0, signedData)), timestamped: Boolean(token), timestampToken: token };
}

/** The certificates carried in a CMS SignedData (e.g. a time-stamp token's TSA chain). */
export function cmsCertificates(der: Buffer): Buffer[] {
  const ci = parse(der);
  if (readOid(child(ci, 0)) !== OID.signedData) return [];
  const sd = child(child(ci, 1), 0);
  const certs = sd.children.find((c) => c.cls === "context" && c.tagNo === 0);
  return (certs?.children ?? []).filter((c) => c.tag === 0x30).map((c) => Buffer.from(c.raw));
}

/** Pulls apart a CMS signature for checks: signed attributes, signature value and the certificates. */
export function readSignedCms(der: Buffer) {
  const ci = parse(der);
  const sd = child(child(ci, 1), 0);
  const signerInfo = child(sd.children[sd.children.length - 1], 0);
  const attrs = signerInfo.children.find((c) => c.cls === "context" && c.tagNo === 0)!;
  const unsigned = signerInfo.children.find((c) => c.cls === "context" && c.tagNo === 1);
  const signedAttrs = Buffer.concat([Buffer.from([0x31]), attrs.raw.subarray(1)]);
  const attrValue = (node: typeof attrs | undefined, type: string) =>
    node?.children.find((a) => readOid(child(a, 0)) === type)?.children[1]?.children[0] ?? null;
  const digest = attrValue(attrs, OID.messageDigest)?.value ?? null;
  const signature = signerInfo.children.find((c, i) => i > 3 && c.tag === 0x04)!.value;
  return { signedAttrs, digest, signature, certificates: cmsCertificates(der), timestampToken: attrValue(unsigned, OID.timeStampToken)?.raw ?? null };
}
