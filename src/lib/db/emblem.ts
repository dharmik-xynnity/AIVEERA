import zlib from "node:zlib";

/** Generates a small anti-aliased emblem PNG (data URL) for seeded demo organizations. */

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf: Buffer) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Buffer) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}

function hex(c: string): [number, number, number] {
  const n = parseInt(c.replace("#", ""), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function emblemPng(primary: string, accent: string, variant: number, size = 160) {
  const [pr, pg, pb] = hex(primary);
  const [ar, ag, ab] = hex(accent);
  const raw = Buffer.alloc((size * 4 + 1) * size);
  const c = size / 2;
  const S = 3; // supersampling
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0;
    for (let x = 0; x < size; x++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let sy = 0; sy < S; sy++) {
        for (let sx = 0; sx < S; sx++) {
          const px = x + (sx + 0.5) / S - c;
          const py = y + (sy + 0.5) / S - c;
          const d = Math.sqrt(px * px + py * py) / c;
          const diamond = (Math.abs(px) + Math.abs(py)) / c;
          let col: [number, number, number, number] = [0, 0, 0, 0];
          if (d <= 0.98) col = [pr, pg, pb, 255];
          if (d <= 0.84 && d >= 0.78) col = [255, 255, 255, 255];
          if (variant % 3 === 0 && diamond <= 0.5) col = [ar, ag, ab, 255];
          if (variant % 3 === 1 && d <= 0.42) col = [ar, ag, ab, 255];
          if (variant % 3 === 1 && d <= 0.22) col = [255, 255, 255, 255];
          if (variant % 3 === 2 && Math.abs(px) / c < 0.14 && Math.abs(py) / c < 0.55) col = [ar, ag, ab, 255];
          if (variant % 3 === 2 && Math.abs(py) / c < 0.14 && Math.abs(px) / c < 0.55) col = [ar, ag, ab, 255];
          r += col[0]; g += col[1]; b += col[2]; a += col[3];
        }
      }
      const n = S * S;
      const o = y * (size * 4 + 1) + 1 + x * 4;
      const alpha = a / n;
      raw[o] = alpha ? Math.round(r / (a / 255)) : 0;
      raw[o + 1] = alpha ? Math.round(g / (a / 255)) : 0;
      raw[o + 2] = alpha ? Math.round(b / (a / 255)) : 0;
      raw[o + 3] = Math.round(alpha);
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const png = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", zlib.deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
  return `data:image/png;base64,${png.toString("base64")}`;
}
