/**
 * Open Badges baking for PNG images (OB 3.0 §5.3.1.1): the credential is stored in one uncompressed iTXt chunk with
 * the keyword "openbadgecredential". For a VC-JWT the text is the compact JWS. Works in the browser and in Node.
 */

const SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];
export const BAKE_KEYWORD = "openbadgecredential";

let crcTable: Uint32Array | null = null;
function crc32(bytes: Uint8Array) {
  if (!crcTable) {
    crcTable = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      crcTable[n] = c >>> 0;
    }
  }
  let crc = 0xffffffff;
  for (const b of bytes) crc = crcTable[(crc ^ b) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

interface Chunk { type: string; data: Uint8Array; start: number; end: number }

function readChunks(png: Uint8Array): Chunk[] {
  if (png.length < 8 || SIGNATURE.some((b, i) => png[i] !== b)) throw new Error("Not a PNG image");
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
  const chunks: Chunk[] = [];
  let at = 8;
  while (at + 12 <= png.length) {
    const length = view.getUint32(at);
    const type = String.fromCharCode(...png.subarray(at + 4, at + 8));
    const end = at + 12 + length;
    if (end > png.length) throw new Error("Truncated PNG chunk");
    chunks.push({ type, data: png.subarray(at + 8, at + 8 + length), start: at, end });
    at = end;
    if (type === "IEND") break;
  }
  return chunks;
}

function makeChunk(type: string, data: Uint8Array) {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}

const isBakeChunk = (c: Chunk) => c.type === "iTXt" && new TextDecoder().decode(c.data.subarray(0, BAKE_KEYWORD.length + 1)) === `${BAKE_KEYWORD}\0`;

/** Returns a copy of the PNG with the credential baked in (an earlier baked credential is replaced). */
export function bakePng(png: Uint8Array, credential: string): Uint8Array {
  const chunks = readChunks(png);
  const iend = chunks.find((c) => c.type === "IEND");
  if (!iend) throw new Error("PNG has no IEND chunk");
  const encoder = new TextEncoder();
  // keyword \0 compression-flag(0) compression-method(0) language-tag "" \0 translated-keyword "" \0 text
  const text = encoder.encode(credential);
  const data = new Uint8Array(BAKE_KEYWORD.length + 5 + text.length);
  data.set(encoder.encode(BAKE_KEYWORD), 0);
  data.set([0, 0, 0, 0, 0], BAKE_KEYWORD.length);
  data.set(text, BAKE_KEYWORD.length + 5);
  const parts: Uint8Array[] = [png.subarray(0, 8)];
  for (const c of chunks) {
    if (isBakeChunk(c)) continue;
    if (c === iend) parts.push(makeChunk("iTXt", data));
    parts.push(png.subarray(c.start, c.end));
  }
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}

/** Reads a baked credential back out of a PNG, or null if there is none. */
export function readBakedPng(png: Uint8Array): string | null {
  const chunk = readChunks(png).find(isBakeChunk);
  if (!chunk) return null;
  // skip keyword\0, flag, method, then the language tag and translated keyword (each \0-terminated)
  let at = BAKE_KEYWORD.length + 3;
  for (let nulls = 0; nulls < 2 && at < chunk.data.length; at++) if (chunk.data[at] === 0) nulls++;
  return new TextDecoder().decode(chunk.data.subarray(at));
}
