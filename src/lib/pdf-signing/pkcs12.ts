import crypto from "node:crypto";
import { child, octets, parse, readInt, readOid, type Asn1 } from "./asn1";
import { OID, orderChain } from "./x509";

/**
 * Reads a PKCS#12 (.p12 / .pfx) file: verifies its integrity MAC with the password, decrypts the private key and
 * collects the certificates. Supports files from current tools (PBES2: PBKDF2 + AES or 3DES) and older ones
 * (PKCS#12 PBE with SHA-1 and 3DES). RC2-encrypted files work where the runtime still offers RC2.
 */

export class Pkcs12Error extends Error {}

/**
 * Key-derivation work allowed per file. The iteration counts come from the file itself and the PKCS#12 derivation is
 * a synchronous loop, so an uncapped count would let one upload occupy the server; real exports use 2,048 to 600,000
 * per step, and a file runs at most a few steps (MAC, certificates, key).
 */
export const MAX_ITERATIONS = 1_000_000;
const MAX_TOTAL_ITERATIONS = 3_000_000;

interface Work { left: number }

function iterationsOf(node: Asn1, work: Work) {
  const n = readInt(node);
  if (!Number.isSafeInteger(n) || n < 1) throw new Pkcs12Error("This certificate file is damaged.");
  if (n > MAX_ITERATIONS || n > work.left) throw new Pkcs12Error("This certificate file asks for too many key-derivation rounds. Export it again with standard settings.");
  work.left -= n;
  return n;
}

export interface Pkcs12Contents {
  privateKey: crypto.KeyObject;
  /** certificates (DER), leaf first */
  chain: Buffer[];
}

const HASHES: Record<string, { name: string; v: number }> = {
  [OID.sha1]: { name: "sha1", v: 64 },
  [OID.sha256]: { name: "sha256", v: 64 },
  [OID.sha384]: { name: "sha384", v: 128 },
  [OID.sha512]: { name: "sha512", v: 128 },
};

const PRF: Record<string, string> = {
  "1.2.840.113549.2.7": "sha1",
  "1.2.840.113549.2.9": "sha256",
  "1.2.840.113549.2.10": "sha384",
  "1.2.840.113549.2.11": "sha512",
};

const PBES2_CIPHERS: Record<string, { name: string; key: number }> = {
  "2.16.840.1.101.3.4.1.2": { name: "aes-128-cbc", key: 16 },
  "2.16.840.1.101.3.4.1.22": { name: "aes-192-cbc", key: 24 },
  "2.16.840.1.101.3.4.1.42": { name: "aes-256-cbc", key: 32 },
  "1.2.840.113549.3.7": { name: "des-ede3-cbc", key: 24 },
};

/** PKCS#12 PBE schemes (RFC 7292 appendix C): cipher, key and IV lengths */
const PKCS12_PBE: Record<string, { name: string; key: number; iv: number }> = {
  "1.2.840.113549.1.12.1.3": { name: "des-ede3-cbc", key: 24, iv: 8 },
  "1.2.840.113549.1.12.1.4": { name: "des-ede-cbc", key: 16, iv: 8 },
  "1.2.840.113549.1.12.1.5": { name: "rc2-cbc", key: 16, iv: 8 },
  "1.2.840.113549.1.12.1.6": { name: "rc2-40-cbc", key: 5, iv: 8 },
};

const PBES2 = "1.2.840.113549.1.5.13";
const PBKDF2 = "1.2.840.113549.1.5.12";
const BAG = { key: "1.2.840.113549.1.12.10.1.1", shroudedKey: "1.2.840.113549.1.12.10.1.2", cert: "1.2.840.113549.1.12.10.1.3" };
const X509_CERT = "1.2.840.113549.1.9.22.1";

/** Password as a NUL-terminated big-endian BMPString (RFC 7292 appendix B.1). */
function bmpPassword(password: string) {
  const out = Buffer.alloc((password.length + 1) * 2);
  for (let i = 0; i < password.length; i++) out.writeUInt16BE(password.charCodeAt(i), i * 2);
  return out;
}

/** The PKCS#12 key derivation function (RFC 7292 appendix B.2). */
export function pkcs12Kdf(password: string, salt: Buffer, id: 1 | 2 | 3, iterations: number, size: number, hash = "sha1", v = 64) {
  const fill = (src: Buffer) => {
    if (!src.length) return Buffer.alloc(0);
    const len = v * Math.ceil(src.length / v);
    const out = Buffer.alloc(len);
    for (let i = 0; i < len; i++) out[i] = src[i % src.length];
    return out;
  };
  const pw = bmpPassword(password);
  const I = Buffer.concat([fill(salt), fill(pw)]);
  const D = Buffer.alloc(v, id);
  const out: Buffer[] = [];
  let produced = 0;
  while (produced < size) {
    let A = crypto.createHash(hash).update(D).update(I).digest();
    for (let r = 1; r < iterations; r++) A = crypto.createHash(hash).update(A).digest();
    out.push(A);
    produced += A.length;
    if (produced >= size) break;
    const B = Buffer.alloc(v);
    for (let i = 0; i < v; i++) B[i] = A[i % A.length];
    for (let j = 0; j < I.length; j += v) {
      let carry = 1;
      for (let k = v - 1; k >= 0; k--) {
        const sum = I[j + k] + B[k] + carry;
        I[j + k] = sum & 0xff;
        carry = sum >> 8;
      }
    }
  }
  return Buffer.concat(out).subarray(0, size);
}

function decipher(name: string, key: Buffer, iv: Buffer, data: Buffer) {
  let d: crypto.Decipher;
  try {
    d = crypto.createDecipheriv(name, key, iv);
  } catch {
    throw new Pkcs12Error(`This file uses ${name.toUpperCase()} encryption, which is not supported. Export it again with AES (for example: openssl pkcs12 -export -keypbe AES-256-CBC -certpbe AES-256-CBC).`);
  }
  try {
    return Buffer.concat([d.update(data), d.final()]);
  } catch {
    throw new Pkcs12Error("Could not decrypt the file. Check the password.");
  }
}

/** Decrypts content encrypted with a PBES2 or PKCS#12 PBE algorithm identifier. */
function decryptWith(alg: Asn1, data: Buffer, password: string, work: Work): Buffer {
  const id = readOid(child(alg, 0));
  const params = child(alg, 1, "encryption parameters");
  if (id === PBES2) {
    const kdf = child(params, 0);
    const scheme = child(params, 1);
    if (readOid(child(kdf, 0)) !== PBKDF2) throw new Pkcs12Error("Unsupported key derivation in this file.");
    const kp = child(kdf, 1);
    const salt = octets(child(kp, 0));
    const iterations = iterationsOf(child(kp, 1), work);
    const prfNode = kp.children.find((c) => c.tag === 0x30);
    const prf = prfNode ? PRF[readOid(child(prfNode, 0))] : "sha1";
    const cipher = PBES2_CIPHERS[readOid(child(scheme, 0))];
    if (!prf || !cipher) throw new Pkcs12Error("This file uses an unsupported encryption algorithm. Export it again with AES-256.");
    const key = crypto.pbkdf2Sync(Buffer.from(password, "utf8"), salt, iterations, cipher.key, prf);
    return decipher(cipher.name, key, octets(child(scheme, 1, "IV")), data);
  }
  const pbe = PKCS12_PBE[id];
  if (!pbe) throw new Pkcs12Error("This file uses an unsupported encryption algorithm. Export it again with AES-256.");
  const salt = octets(child(params, 0));
  const iterations = iterationsOf(child(params, 1), work);
  work.left -= iterations; // the IV is derived separately
  if (work.left < 0) throw new Pkcs12Error("This certificate file asks for too many key-derivation rounds. Export it again with standard settings.");
  const key = pkcs12Kdf(password, salt, 1, iterations, pbe.key);
  const iv = pkcs12Kdf(password, salt, 2, iterations, pbe.iv);
  return decipher(pbe.name, key, iv, data);
}

function verifyMac(pfx: Asn1, authSafe: Buffer, password: string, work: Work) {
  const macData = pfx.children[2];
  if (!macData) return; // files without a MAC (rare) rely on the encryption alone
  const digestInfo = child(macData, 0);
  const algId = readOid(child(child(digestInfo, 0), 0));
  const hash = HASHES[algId];
  if (!hash) throw new Pkcs12Error("This file uses an unsupported integrity check. Export it again with a SHA-256 MAC.");
  const expected = octets(child(digestInfo, 1));
  const salt = octets(child(macData, 1));
  const iterations = macData.children[2] ? iterationsOf(macData.children[2], work) : 1;
  const tryPassword = (pw: string) => {
    const key = pkcs12Kdf(pw, salt, 3, iterations, crypto.createHash(hash.name).digest().length, hash.name, hash.v);
    const mac = crypto.createHmac(hash.name, key).update(authSafe).digest();
    return mac.length === expected.length && crypto.timingSafeEqual(mac, expected);
  };
  if (!tryPassword(password)) throw new Pkcs12Error("Wrong password for this certificate file.");
}

function contentInfoData(ci: Asn1, password: string, work: Work): Buffer {
  const type = readOid(child(ci, 0));
  const content = child(ci, 1, "content");
  if (type === OID.data) return octets(child(content, 0));
  if (type === OID.encryptedData) {
    const eci = child(child(content, 0), 1, "encrypted content info");
    const encrypted = eci.children[2];
    if (!encrypted) return Buffer.alloc(0);
    // [0] IMPLICIT OCTET STRING: primitive, or constructed from OCTET STRING parts
    const data = encrypted.constructed ? Buffer.concat(encrypted.children.map(octets)) : encrypted.value;
    return decryptWith(child(eci, 1), data, password, work);
  }
  throw new Pkcs12Error("This file uses public-key protected content, which is not supported.");
}

export function readPkcs12(file: Uint8Array, password: string): Pkcs12Contents {
  let pfx: Asn1;
  try {
    pfx = parse(file);
    if (pfx.tag !== 0x30 || readInt(child(pfx, 0)) !== 3) throw new Error();
  } catch {
    throw new Pkcs12Error("This is not a PKCS#12 (.p12 / .pfx) file.");
  }
  const authSafeInfo = child(pfx, 1);
  if (readOid(child(authSafeInfo, 0)) !== OID.data) throw new Pkcs12Error("This file uses public-key integrity, which is not supported.");
  const authSafe = octets(child(child(authSafeInfo, 1), 0));
  const work: Work = { left: MAX_TOTAL_ITERATIONS };
  verifyMac(pfx, authSafe, password, work);

  const keys: crypto.KeyObject[] = [];
  const certs: Buffer[] = [];
  for (const ci of parse(authSafe).children) {
    const safeContents = contentInfoData(ci, password, work);
    if (!safeContents.length) continue;
    for (const bag of parse(safeContents).children) {
      const type = readOid(child(bag, 0));
      const value = child(child(bag, 1), 0);
      if (type === BAG.key) keys.push(crypto.createPrivateKey({ key: value.raw, format: "der", type: "pkcs8" }));
      else if (type === BAG.shroudedKey) {
        const plain = decryptWith(child(value, 0), octets(child(value, 1)), password, work);
        keys.push(crypto.createPrivateKey({ key: plain, format: "der", type: "pkcs8" }));
      } else if (type === BAG.cert && readOid(child(value, 0)) === X509_CERT) {
        certs.push(Buffer.from(octets(child(child(value, 1), 0))));
      }
    }
  }
  if (!keys.length) throw new Pkcs12Error("The file has no private key. Export the certificate together with its private key.");
  if (!certs.length) throw new Pkcs12Error("The file has no certificate.");
  for (const key of keys) {
    try {
      return { privateKey: key, chain: orderChain(certs, key) };
    } catch {
      // try the next key
    }
  }
  throw new Pkcs12Error("The file has no certificate that matches its private key.");
}
