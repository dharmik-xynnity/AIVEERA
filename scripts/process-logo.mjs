// Builds brand assets from the official transparent logo (assets/brand/aiveera-logo-source.png).
// Cuts the symbol, wordmark and tagline, and composes lockups for light and dark backgrounds.
// Usage: node scripts/process-logo.mjs
import fs from "node:fs";
import path from "node:path";
import sharp from "sharp";

const root = process.cwd();
const SRC = path.join(root, "assets/brand/aiveera-logo-source.png");
const OUT = path.join(root, "public/brand");
const APP = path.join(root, "src/app");
fs.mkdirSync(OUT, { recursive: true });

const { data, info } = await sharp(SRC).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
const { width: W, height: H } = info;
const inkAt = (x, y) => data[(y * W + x) * 4 + 3] > 16;

const bands = [];
let run = null;
for (let y = 0; y < H; y++) {
  let ink = 0;
  let left = W;
  let right = 0;
  for (let x = 0; x < W; x++) {
    if (!inkAt(x, y)) continue;
    ink++;
    if (x < left) left = x;
    if (x > right) right = x;
  }
  if (ink > 8) {
    if (!run) run = { top: y, bottom: y, left, right };
    else {
      run.bottom = y;
      run.left = Math.min(run.left, left);
      run.right = Math.max(run.right, right);
    }
  } else if (run) {
    bands.push(run);
    run = null;
  }
}
if (run) bands.push(run);
if (bands.length < 3) throw new Error(`Expected mark, wordmark and tagline, found ${bands.length} bands`);

const pad = (b, extra = 2) => ({
  left: Math.max(0, b.left - extra),
  top: Math.max(0, b.top - extra),
  width: Math.min(W, b.right + extra + 1) - Math.max(0, b.left - extra),
  height: Math.min(H, b.bottom + extra + 1) - Math.max(0, b.top - extra),
});
const base = () => sharp(data, { raw: { width: W, height: H, channels: 4 } });
const cut = async (r) => base().extract(r).png().toBuffer().then((b) => sharp(b).trim({ threshold: 1 }).png().toBuffer());

// recolor for dark backgrounds: dark navy -> white, lighten mid-dark blues, keep bright cyan/blue accents
async function forDark(buf, mode) {
  const { data: d, info: i } = await sharp(buf).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  for (let p = 0; p < d.length; p += 4) {
    if (!d[p + 3]) continue;
    const lum = (0.2126 * d[p] + 0.7152 * d[p + 1] + 0.0722 * d[p + 2]) / 255;
    if (mode === "text") {
      if (lum < 0.42) d[p] = d[p + 1] = d[p + 2] = 255;
    } else {
      const k = Math.max(0, 0.38 - lum) * 1.7;
      for (let c = 0; c < 3; c++) d[p + c] = Math.round(d[p + c] + (255 - d[p + c]) * k);
    }
  }
  return sharp(d, { raw: { width: i.width, height: i.height, channels: 4 } }).png().toBuffer();
}

const markBox = pad(bands[0]);
const wordBox = pad(bands[1]);
const tagBox = pad(bands[bands.length - 1]);
const mark = await cut(markBox);
const word = await cut(wordBox);
const tag = await cut(tagBox);
const full = await cut({
  left: Math.min(markBox.left, wordBox.left, tagBox.left),
  top: markBox.top,
  width: Math.max(markBox.left + markBox.width, wordBox.left + wordBox.width, tagBox.left + tagBox.width) - Math.min(markBox.left, wordBox.left, tagBox.left),
  height: tagBox.top + tagBox.height - markBox.top,
});
const markDark = await forDark(mark, "mark");
const wordDark = await forDark(word, "text");
const tagDark = await forDark(tag, "text");
const placed = async (piece, box) => {
  const trimmed = await sharp(piece).trim({ threshold: 1 }).png().toBuffer();
  const m = await sharp(trimmed).metadata();
  return { input: trimmed, left: box.left + Math.round((box.width - m.width) / 2), top: box.top + Math.round((box.height - m.height) / 2) };
};
const canvasW = Math.max(markBox.left + markBox.width, wordBox.left + wordBox.width, tagBox.left + tagBox.width);
const canvasH = tagBox.top + tagBox.height;
const fullDark = await sharp({ create: { width: canvasW, height: canvasH, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
  .composite([await placed(markDark, markBox), await placed(wordDark, wordBox), await placed(tagDark, tagBox)])
  .png()
  .toBuffer()
  .then((b) => sharp(b).trim({ threshold: 1 }).png().toBuffer());

const meta = async (b) => sharp(b).metadata();

/** mark on the left, wordmark (+ optional tagline) on the right — like the official horizontal logo */
async function horizontal(m, w, t) {
  const MH = 300;
  const mm = await sharp(m).resize({ height: MH }).toBuffer();
  const mmw = (await meta(mm)).width;
  const WH = Math.round(MH * 0.42);
  const ww = await sharp(w).resize({ height: WH }).toBuffer();
  const www = (await meta(ww)).width;
  let tt = null;
  let tth = 0;
  if (t) {
    tt = await sharp(t).resize({ width: Math.round(www * 0.98) }).toBuffer();
    tth = (await meta(tt)).height;
  }
  const gap = 46;
  const colH = WH + (tt ? 26 + tth : 0);
  const width = mmw + gap + www;
  const top = Math.round((MH - colH) / 2) + 6;
  const layers = [
    { input: mm, left: 0, top: 0 },
    { input: ww, left: mmw + gap, top },
  ];
  if (tt) layers.push({ input: tt, left: mmw + gap + Math.round(www * 0.01), top: top + WH + 26 });
  return sharp({ create: { width, height: MH, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).composite(layers).png().toBuffer();
}

const files = {
  "aivira-logo-stacked.png": full,
  "aivira-logo-stacked-dark.png": fullDark,
  "aivira-mark.png": mark,
  "aivira-mark-dark.png": markDark,
  "aivira-wordmark.png": word,
  "aivira-wordmark-dark.png": wordDark,
  "aivira-tagline.png": tag,
  "aivira-logo.png": await horizontal(mark, word, tag),
  "aivira-logo-dark.png": await horizontal(markDark, wordDark, tagDark),
  "aivira-logo-compact.png": await horizontal(mark, word, null),
  "aivira-logo-compact-dark.png": await horizontal(markDark, wordDark, null),
};
for (const [name, buf] of Object.entries(files)) {
  const max = name.includes("stacked") ? 1000 : name.includes("mark") ? 600 : 1400;
  await sharp(buf).resize({ width: max, withoutEnlargement: true }).png({ compressionLevel: 9 }).toFile(path.join(OUT, name));
}

// ---- icons: symbol on a white rounded tile ----
async function appIcon(size) {
  const pad = Math.round(size * 0.12);
  const inner = await sharp(mark).resize({ width: size - pad * 2, height: size - pad * 2, fit: "contain", background: { r: 0, g: 0, b: 0, alpha: 0 } }).toBuffer();
  const r = Math.round(size * 0.22);
  const tile = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}"><rect width="${size}" height="${size}" rx="${r}" fill="#ffffff"/></svg>`);
  return sharp(tile).composite([{ input: inner, left: pad, top: pad }]).png().toBuffer();
}
await sharp(await appIcon(512)).toFile(path.join(OUT, "aivira-app-icon.png"));
await sharp(await appIcon(256)).toFile(path.join(APP, "icon.png"));
await sharp(await appIcon(180)).toFile(path.join(APP, "apple-icon.png"));
for (const stale of ["icon.svg"]) if (fs.existsSync(path.join(APP, stale))) fs.unlinkSync(path.join(APP, stale));
for (const stale of fs.readdirSync(OUT)) if (stale.endsWith(".svg")) fs.unlinkSync(path.join(OUT, stale));

for (const f of fs.readdirSync(OUT)) {
  const m = await sharp(path.join(OUT, f)).metadata();
  console.log(f.padEnd(34), `${m.width}×${m.height}`);
}
