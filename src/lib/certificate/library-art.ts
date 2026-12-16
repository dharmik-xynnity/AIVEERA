/**
 * Built-in artwork for the Studio "Elements" library: vector shapes, icons and emojis.
 *
 * Library art is placed on the canvas as an `image` element (a PNG data URL) so it renders identically in the
 * SVG preview and in the PDF (pdf-lib cannot draw emoji glyphs or arbitrary SVG). Vector art keeps its source
 * markup in `vector` (using `currentColor`) so it can be recoloured later; the server re-renders it from that
 * markup when saving, so library elements cannot be used to smuggle arbitrary uploaded images past plan limits.
 */

export const LIBRARY_RENDER_SIZE = 256;
export const MAX_VECTOR_LENGTH = 20_000;
export const MAX_EMOJI_SRC_LENGTH = 160_000;

const ALLOWED_TAGS = new Set(["svg", "g", "path", "circle", "ellipse", "rect", "line", "polyline", "polygon"]);
const ALLOWED_ATTRS = new Set([
  "xmlns", "viewbox", "width", "height", "fill", "stroke", "stroke-width", "stroke-linecap", "stroke-linejoin", "stroke-miterlimit",
  "fill-rule", "clip-rule", "d", "cx", "cy", "r", "rx", "ry", "x", "y", "x1", "y1", "x2", "y2", "points", "transform", "opacity",
  "fill-opacity", "stroke-opacity", "class",
]);

/** Returns a clean SVG string limited to basic geometry, or null if the markup is not acceptable. */
export function sanitizeVector(svg: string): string | null {
  if (typeof svg !== "string" || svg.length > MAX_VECTOR_LENGTH) return null;
  const s = svg.trim();
  if (!/^<svg[\s>]/i.test(s) || !/<\/svg>$/i.test(s)) return null;
  if (/<!|<\?|&/.test(s)) return null; // no doctypes, comments, CDATA, processing instructions or entities
  const tagRe = /<\/?([a-zA-Z][\w-]*)((?:\s+[a-zA-Z_:][\w:.-]*\s*=\s*"[^"<>]*")*)\s*\/?>/g;
  let consumed = "";
  let m: RegExpExecArray | null;
  while ((m = tagRe.exec(s))) {
    if (!ALLOWED_TAGS.has(m[1].toLowerCase())) return null;
    const attrRe = /([a-zA-Z_:][\w:.-]*)\s*=\s*"([^"<>]*)"/g;
    let a: RegExpExecArray | null;
    while ((a = attrRe.exec(m[2]))) {
      if (!ALLOWED_ATTRS.has(a[1].toLowerCase())) return null;
      if (/url\(|javascript:|expression\(/i.test(a[2])) return null;
    }
    consumed += m[0];
  }
  // everything outside tags must be whitespace: no text nodes, no unparsed markup
  if (s.replace(tagRe, "").trim() !== "") return null;
  return consumed ? s : null;
}

/** Applies a colour to `currentColor` and fixes the output size. */
export function tintVector(svg: string, color: string, size = LIBRARY_RENDER_SIZE): string {
  return svg
    .replace(/currentColor/g, color)
    .replace(/^<svg([^>]*)>/i, (_, attrs: string) => `<svg${attrs.replace(/\s(width|height)="[^"]*"/g, "")} width="${size}" height="${size}">`);
}

// ---------------------------------------------------------------- vector shapes
const poly = (pts: [number, number][]) => pts.map(([x, y]) => `${x.toFixed(2)},${y.toFixed(2)}`).join(" ");
const star = (points: number, outer: number, inner: number, rot = -90): [number, number][] =>
  Array.from({ length: points * 2 }, (_, i) => {
    const r = i % 2 ? inner : outer;
    const a = ((rot + (i * 180) / points) * Math.PI) / 180;
    return [50 + r * Math.cos(a), 50 + r * Math.sin(a)];
  });
const ngon = (n: number, rot = -90): [number, number][] =>
  Array.from({ length: n }, (_, i) => {
    const a = ((rot + (i * 360) / n) * Math.PI) / 180;
    return [50 + 48 * Math.cos(a), 50 + 48 * Math.sin(a)];
  });
const svg100 = (body: string) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">${body}</svg>`;
const filled = (shape: string) => svg100(shape.replace("/>", ` fill="currentColor"/>`));

export interface VectorShape { key: string; label: string; svg: string; color: string }

export const VECTOR_SHAPES: VectorShape[] = [
  { key: "triangle", label: "Triangle", color: "#7c3aed", svg: filled(`<polygon points="${poly([[50, 4], [96, 92], [4, 92]])}"/>`) },
  { key: "diamond", label: "Diamond", color: "#0891b2", svg: filled(`<polygon points="${poly([[50, 2], [98, 50], [50, 98], [2, 50]])}"/>`) },
  { key: "pentagon", label: "Pentagon", color: "#16a34a", svg: filled(`<polygon points="${poly(ngon(5))}"/>`) },
  { key: "hexagon", label: "Hexagon", color: "#2563eb", svg: filled(`<polygon points="${poly(ngon(6, 0))}"/>`) },
  { key: "octagon", label: "Octagon", color: "#dc2626", svg: filled(`<polygon points="${poly(ngon(8, 22.5))}"/>`) },
  { key: "star", label: "Star", color: "#f59e0b", svg: filled(`<polygon points="${poly(star(5, 48, 20))}"/>`) },
  { key: "star6", label: "Six-point star", color: "#d97706", svg: filled(`<polygon points="${poly(star(6, 48, 26))}"/>`) },
  { key: "burst", label: "Starburst", color: "#b8860b", svg: filled(`<polygon points="${poly(star(16, 48, 38))}"/>`) },
  { key: "heart", label: "Heart", color: "#e11d48", svg: filled(`<path d="M50 90 C20 68 4 52 4 32 C4 16 16 6 29 6 C39 6 46 12 50 20 C54 12 61 6 71 6 C84 6 96 16 96 32 C96 52 80 68 50 90 Z"/>`) },
  { key: "arrow", label: "Arrow", color: "#334155", svg: filled(`<polygon points="${poly([[2, 36], [58, 36], [58, 14], [98, 50], [58, 86], [58, 64], [2, 64]])}"/>`) },
  { key: "chevron", label: "Chevron", color: "#0f766e", svg: filled(`<polygon points="${poly([[4, 10], [60, 10], [96, 50], [60, 90], [4, 90], [40, 50]])}"/>`) },
  { key: "shield", label: "Shield", color: "#1e3a8a", svg: filled(`<path d="M50 3 L92 17 V46 C92 71 74 88 50 97 C26 88 8 71 8 46 V17 Z"/>`) },
  { key: "ribbon", label: "Ribbon banner", color: "#b91c1c", svg: filled(`<polygon points="${poly([[0, 30], [14, 30], [14, 22], [86, 22], [86, 30], [100, 30], [90, 50], [100, 70], [86, 70], [86, 78], [14, 78], [14, 70], [0, 70], [10, 50]])}"/>`) },
  { key: "speech", label: "Speech bubble", color: "#4f46e5", svg: filled(`<path d="M12 8 H88 C94 8 98 12 98 18 V62 C98 68 94 72 88 72 H40 L18 92 L22 72 H12 C6 72 2 68 2 62 V18 C2 12 6 8 12 8 Z"/>`) },
  { key: "cross", label: "Plus", color: "#059669", svg: filled(`<polygon points="${poly([[36, 4], [64, 4], [64, 36], [96, 36], [96, 64], [64, 64], [64, 96], [36, 96], [36, 64], [4, 64], [4, 36], [36, 36]])}"/>`) },
  { key: "crescent", label: "Crescent", color: "#ca8a04", svg: filled(`<path d="M62 4 C36 8 18 28 18 52 C18 76 38 96 64 96 C76 96 86 92 94 84 C88 86 82 87 76 87 C52 87 34 68 34 46 C34 28 46 12 62 4 Z"/>`) },
  { key: "laurel", label: "Laurel wreath", color: "#b8860b", svg: svg100(laurelBody()) },
  { key: "medallion", label: "Medallion", color: "#b8860b", svg: svg100(`<polygon fill="currentColor" points="${poly(star(24, 48, 42))}"/><circle cx="50" cy="50" r="34" fill="none" stroke="#ffffff" stroke-width="2.5"/>`) },
];

function laurelBody(): string {
  // two mirrored branches of leaves following the lower-left / lower-right arc, open at the top
  const parts: string[] = [];
  const n = 8;
  for (let i = 0; i < n; i++) {
    const deg = 100 + (i * 135) / (n - 1); // 100° (bottom) → 235° (upper left)
    const a = (deg * Math.PI) / 180;
    const cx = 50 + 38 * Math.cos(a);
    const cy = 52 + 38 * Math.sin(a);
    const rot = deg + 90 + 40; // along the tangent, angled outward
    const size = 1 - i * 0.04;
    for (const [x, r] of [[cx, rot], [100 - cx, 180 - rot]] as const) {
      parts.push(`<ellipse cx="${x.toFixed(2)}" cy="${cy.toFixed(2)}" rx="${(4.2 * size).toFixed(2)}" ry="${(9.5 * size).toFixed(2)}" transform="rotate(${(r - 90).toFixed(1)} ${x.toFixed(2)} ${cy.toFixed(2)})" fill="currentColor"/>`);
    }
  }
  parts.push(`<path d="M44 93 C30 88 16 76 13 58" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>`);
  parts.push(`<path d="M56 93 C70 88 84 76 87 58" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>`);
  return parts.join("");
}

// ---------------------------------------------------------------- emojis
export const EMOJI_GROUPS: { label: string; items: [string, string][] }[] = [
  { label: "Achievement", items: [["🏆", "trophy"], ["🥇", "gold medal first"], ["🥈", "silver medal second"], ["🥉", "bronze medal third"], ["🏅", "sports medal"], ["🎖️", "military medal"], ["🎗️", "reminder ribbon"], ["👑", "crown"], ["⭐", "star"], ["🌟", "glowing star"], ["✨", "sparkles"], ["💎", "gem diamond"], ["🎯", "target bullseye"], ["🚀", "rocket launch"], ["💯", "hundred perfect score"], ["🔥", "fire streak"]] },
  { label: "Education", items: [["🎓", "graduation cap"], ["📜", "scroll diploma"], ["📚", "books"], ["📖", "open book"], ["✏️", "pencil"], ["🖋️", "fountain pen"], ["📝", "memo"], ["🧠", "brain"], ["💡", "idea light bulb"], ["🔬", "microscope science"], ["🧪", "test tube lab"], ["🧮", "abacus math"], ["🌍", "globe earth"], ["🏫", "school"], ["🎒", "backpack"], ["🖥️", "computer"]] },
  { label: "Celebration", items: [["🎉", "party popper"], ["🎊", "confetti ball"], ["🥳", "party face"], ["🎁", "gift present"], ["🎈", "balloon"], ["🎂", "birthday cake"], ["🍾", "champagne"], ["🥂", "cheers toast"], ["🎆", "fireworks"], ["🎇", "sparkler"], ["🪅", "pinata"], ["🎀", "ribbon bow"]] },
  { label: "People & hands", items: [["👏", "clapping hands applause"], ["🙌", "raising hands"], ["👍", "thumbs up"], ["🤝", "handshake"], ["✌️", "victory"], ["💪", "strong flexed biceps"], ["🙏", "thank you"], ["😊", "smile happy"], ["😎", "cool sunglasses"], ["🤩", "star struck"], ["🧑‍🎓", "student"], ["🧑‍🏫", "teacher"], ["🧑‍💻", "technologist"], ["🧑‍⚕️", "health worker"], ["🧑‍🔬", "scientist"], ["🦸", "superhero"]] },
  { label: "Symbols", items: [["✅", "check mark done"], ["☑️", "check box"], ["✔️", "tick"], ["❤️", "red heart love"], ["💙", "blue heart"], ["💚", "green heart"], ["💛", "yellow heart"], ["💜", "purple heart"], ["♾️", "infinity"], ["⚡", "lightning"], ["🔒", "lock secure"], ["🛡️", "shield"], ["⚖️", "scales justice law"], ["🔑", "key"], ["📌", "pin"], ["🏁", "finish flag"]] },
  { label: "Nature", items: [["🌸", "cherry blossom flower"], ["🌹", "rose"], ["🌻", "sunflower"], ["🌿", "herb leaf"], ["🍀", "four leaf clover luck"], ["🌳", "tree"], ["🌈", "rainbow"], ["☀️", "sun"], ["🌙", "moon"], ["❄️", "snowflake"], ["🌊", "wave ocean"], ["🦋", "butterfly"], ["🕊️", "dove peace"], ["🦁", "lion"], ["🦅", "eagle"], ["🐝", "bee"]] },
  { label: "Activities", items: [["⚽", "soccer football"], ["🏀", "basketball"], ["🏏", "cricket"], ["🎾", "tennis"], ["🏊", "swimming"], ["🚴", "cycling"], ["🏃", "running"], ["🧘", "yoga"], ["🎨", "art palette"], ["🎭", "theater"], ["🎵", "music note"], ["🎸", "guitar"], ["📷", "camera photo"], ["🎬", "film clapper"], ["♟️", "chess"], ["🧩", "puzzle"]] },
];

// ---------------------------------------------------------------- client-side rasterizers
function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("Could not render artwork"));
    img.src = src;
  });
}

/** Renders a `currentColor` SVG to a square PNG data URL in the given colour (browser only). */
export async function rasterizeVector(svg: string, color: string, size = LIBRARY_RENDER_SIZE): Promise<string> {
  const markup = tintVector(svg, color, size);
  const img = await loadImage(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(markup)}`);
  const c = document.createElement("canvas");
  c.width = size;
  c.height = size;
  c.getContext("2d")!.drawImage(img, 0, 0, size, size);
  return c.toDataURL("image/png");
}

/** Renders an emoji with the platform colour-emoji font to a trimmed PNG data URL (browser only). */
export function rasterizeEmoji(emoji: string, size = 192): string {
  const c = document.createElement("canvas");
  c.width = size;
  c.height = size;
  const ctx = c.getContext("2d")!;
  ctx.font = `${Math.round(size * 0.78)}px "Segoe UI Emoji","Apple Color Emoji","Noto Color Emoji","Twemoji Mozilla",sans-serif`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  const m = ctx.measureText(emoji);
  const yOffset = (m.actualBoundingBoxAscent - m.actualBoundingBoxDescent) / 2;
  ctx.fillText(emoji, size / 2, size / 2 + yOffset);
  return c.toDataURL("image/png");
}
