import crypto from "node:crypto";
import { algorithm, bool, child, int, octet, octets, parse, readInt, readOid, seq } from "./asn1";
import { OID } from "./x509";

/**
 * RFC 3161 time-stamp client. The time-stamp proves the signature existed before the signing certificate expired,
 * so readers keep accepting it afterwards. The authority is a platform setting (platform_settings.pdf_tsa_url).
 */

export function timestampRequest(sha256: Buffer, nonce: Buffer) {
  return seq(int(1), seq(algorithm(OID.sha256), octet(sha256)), int(nonce), bool(true));
}

/** Checks a TimeStampResp and returns its token; throws when the authority refused or answered for other data. */
export function readTimestampResponse(der: Buffer, sha256: Buffer, nonce: Buffer): Buffer {
  const resp = parse(der);
  const status = readInt(child(child(resp, 0), 0));
  if (status !== 0 && status !== 1) throw new Error(`time-stamp authority refused the request (status ${status})`);
  const token = child(resp, 1, "time-stamp token");
  if (readOid(child(token, 0)) !== OID.signedData) throw new Error("time-stamp token is not SignedData");
  // SignedData → encapContentInfo → [0] eContent (OCTET STRING with TSTInfo)
  const encap = child(child(child(token, 1), 0), 2);
  if (readOid(child(encap, 0)) !== OID.tstInfo) throw new Error("time-stamp token has no TSTInfo");
  const tst = parse(octets(child(child(encap, 1), 0)));
  const imprint = child(tst, 2);
  if (!octets(child(imprint, 1)).equals(sha256)) throw new Error("time-stamp is for different data");
  const tokenNonce = tst.children.find((c) => c.tag === 0x02 && c !== tst.children[0] && c !== tst.children[3]);
  if (tokenNonce && !Buffer.from(int(nonce)).equals(Buffer.from(tokenNonce.raw))) throw new Error("time-stamp nonce does not match");
  return Buffer.from(token.raw);
}

export async function requestTimestamp(sha256: Buffer, url: string, timeoutMs = 8000): Promise<Buffer | null> {
  const nonce = Buffer.concat([Buffer.from([0x01]), crypto.randomBytes(7)]);
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/timestamp-query", accept: "application/timestamp-reply" },
    body: new Uint8Array(timestampRequest(sha256, nonce)),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) throw new Error(`time-stamp authority answered HTTP ${res.status}`);
  return readTimestampResponse(Buffer.from(await res.arrayBuffer()), sha256, nonce);
}
