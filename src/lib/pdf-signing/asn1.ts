/**
 * Minimal ASN.1 reader (BER, including indefinite lengths) and DER writer for the PDF signing code (AV-70):
 * PKCS#12 files, X.509 certificates, CMS SignedData and RFC 3161 time-stamp messages.
 */

export interface Asn1 {
  /** identifier octet (class, constructed bit and low tag number) */
  tag: number;
  cls: "universal" | "application" | "context" | "private";
  constructed: boolean;
  tagNo: number;
  /** the whole element (header + content [+ end-of-contents]) */
  raw: Buffer;
  /** content octets (for an indefinite-length element: without the end-of-contents marker) */
  value: Buffer;
  children: Asn1[];
}

const CLASSES = ["universal", "application", "context", "private"] as const;

function readOne(buf: Buffer, start: number, end: number): Asn1 {
  let p = start;
  if (p + 2 > end) throw new Error("ASN.1: truncated element");
  const tag = buf[p++];
  let tagNo = tag & 0x1f;
  if (tagNo === 0x1f) {
    tagNo = 0;
    let b: number;
    do {
      if (p >= end) throw new Error("ASN.1: truncated tag");
      b = buf[p++];
      tagNo = tagNo * 128 + (b & 0x7f);
    } while (b & 0x80);
  }
  const constructed = (tag & 0x20) !== 0;
  let len = buf[p++];
  let indefinite = false;
  if (len === 0x80) {
    if (!constructed) throw new Error("ASN.1: indefinite length on a primitive element");
    indefinite = true;
  } else if (len & 0x80) {
    const n = len & 0x7f;
    if (n > 4 || p + n > end) throw new Error("ASN.1: bad length");
    len = 0;
    for (let i = 0; i < n; i++) len = len * 256 + buf[p++];
  }
  const node: Asn1 = { tag, cls: CLASSES[tag >> 6], constructed, tagNo, raw: buf, value: buf, children: [] };
  if (indefinite) {
    let q = p;
    while (true) {
      if (q + 2 > end) throw new Error("ASN.1: missing end-of-contents");
      if (buf[q] === 0 && buf[q + 1] === 0) break;
      const child = readOne(buf, q, end);
      node.children.push(child);
      q += child.raw.length;
    }
    node.value = buf.subarray(p, q);
    node.raw = buf.subarray(start, q + 2);
    return node;
  }
  if (p + len > end) throw new Error("ASN.1: element runs past its parent");
  node.value = buf.subarray(p, p + len);
  node.raw = buf.subarray(start, p + len);
  if (constructed) {
    let q = p;
    while (q < p + len) {
      const child = readOne(buf, q, p + len);
      node.children.push(child);
      q += child.raw.length;
    }
  }
  return node;
}

/** Parses one element from the start of `input` (trailing bytes are ignored). */
export function parse(input: Uint8Array): Asn1 {
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(input.buffer, input.byteOffset, input.byteLength);
  return readOne(buf, 0, buf.length);
}

/** Child `i`, or an error naming what was expected. */
export function child(node: Asn1, i: number, what = "element"): Asn1 {
  const c = node.children[i];
  if (!c) throw new Error(`ASN.1: missing ${what}`);
  return c;
}

/** Content of an OCTET STRING (joins the parts of a constructed one). */
export function octets(node: Asn1): Buffer {
  return node.constructed ? Buffer.concat(node.children.map(octets)) : node.value;
}

export function readOid(node: Asn1): string {
  const v = node.value;
  if (!v.length) throw new Error("ASN.1: empty OID");
  const parts: number[] = [];
  let n = 0;
  for (let i = 0; i < v.length; i++) {
    n = n * 128 + (v[i] & 0x7f);
    if (!(v[i] & 0x80)) {
      parts.push(n);
      n = 0;
    }
  }
  const first = parts.shift()!;
  const a = first < 40 ? 0 : first < 80 ? 1 : 2;
  return [a, first - a * 40, ...parts].join(".");
}

export function readInt(node: Asn1): number {
  let n = 0;
  for (const b of node.value) n = n * 256 + b;
  return n;
}

export function readTime(node: Asn1): Date {
  const s = node.value.toString("latin1");
  const m = /^(\d{2}|\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})?(?:\.\d+)?Z$/.exec(s);
  if (!m) throw new Error(`ASN.1: unsupported time ${s}`);
  let year = Number(m[1]);
  if (m[1].length === 2) year += year >= 50 ? 1900 : 2000;
  return new Date(Date.UTC(year, Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]), Number(m[6] ?? 0)));
}

// ---------------------------------------------------------------------------------------------------- DER writer

function lengthBytes(n: number): Buffer {
  if (n < 0x80) return Buffer.from([n]);
  const bytes: number[] = [];
  while (n > 0) {
    bytes.unshift(n & 0xff);
    n = Math.floor(n / 256);
  }
  return Buffer.from([0x80 | bytes.length, ...bytes]);
}

export function tlv(tag: number, content: Buffer | Buffer[]): Buffer {
  const body = Array.isArray(content) ? Buffer.concat(content) : content;
  return Buffer.concat([Buffer.from([tag]), lengthBytes(body.length), body]);
}

export const seq = (...items: Buffer[]) => tlv(0x30, items);
/** SET OF, sorted by encoding as DER requires */
export const set = (...items: Buffer[]) => tlv(0x31, [...items].sort(Buffer.compare));
export const nul = () => Buffer.from([0x05, 0x00]);
export const bool = (v: boolean) => Buffer.from([0x01, 0x01, v ? 0xff : 0x00]);
export const octet = (b: Buffer) => tlv(0x04, b);
export const utf8 = (s: string) => tlv(0x0c, Buffer.from(s, "utf8"));
export const printable = (s: string) => tlv(0x13, Buffer.from(s, "latin1"));
/** [n] EXPLICIT (constructed) */
export const explicit = (n: number, ...items: Buffer[]) => tlv(0xa0 | n, items);
export const bitString = (b: Buffer, unused = 0) => tlv(0x03, [Buffer.from([unused]), b]);

/** The content of a DER element (drops its header), e.g. to re-tag a SET as [0] IMPLICIT. */
export function contentOf(der: Buffer): Buffer {
  return parse(der).value;
}

export function oid(dotted: string): Buffer {
  const parts = dotted.split(".").map(Number);
  const out: number[] = [];
  const push = (n: number) => {
    const bytes = [n & 0x7f];
    n = Math.floor(n / 128);
    while (n > 0) {
      bytes.unshift((n & 0x7f) | 0x80);
      n = Math.floor(n / 128);
    }
    out.push(...bytes);
  };
  push(parts[0] * 40 + parts[1]);
  for (const p of parts.slice(2)) push(p);
  return tlv(0x06, Buffer.from(out));
}

/** INTEGER from a non-negative number or big-endian unsigned bytes. */
export function int(v: number | bigint | Buffer): Buffer {
  let bytes: Buffer;
  if (Buffer.isBuffer(v)) {
    bytes = v;
    let i = 0;
    while (i < bytes.length - 1 && bytes[i] === 0) i++;
    bytes = bytes.subarray(i);
  } else {
    let n = BigInt(v);
    const out: number[] = [];
    do {
      out.unshift(Number(n & 0xffn));
      n >>= 8n;
    } while (n > 0n);
    bytes = Buffer.from(out);
  }
  if (!bytes.length) bytes = Buffer.from([0]);
  if (bytes[0] & 0x80) bytes = Buffer.concat([Buffer.from([0]), bytes]);
  return tlv(0x02, bytes);
}

const pad = (n: number, w = 2) => String(n).padStart(w, "0");

/** UTCTime before 2050, GeneralizedTime after (RFC 5280). */
export function time(d: Date): Buffer {
  const rest = `${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}Z`;
  const y = d.getUTCFullYear();
  return y < 2050 ? tlv(0x17, Buffer.from(`${pad(y % 100)}${rest}`, "latin1")) : tlv(0x18, Buffer.from(`${y}${rest}`, "latin1"));
}

export const algorithm = (id: string, params: Buffer | null = nul()) => (params ? seq(oid(id), params) : seq(oid(id)));
