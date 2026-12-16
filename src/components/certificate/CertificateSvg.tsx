import QRCode from "qrcode";
import type { TemplateDesign } from "@/lib/types";
import { buildLayout, gradientAxis, pageSize, type LayoutElement, type RenderData, type TextShadow } from "@/lib/certificate/layout";
import { FONTS, hanScript, preferHan, type HanScript } from "@/lib/certificate/fonts";
// Japanese and Korean fonts (unicode-range: a page downloads only the pieces it shows)
import "@fontsource/noto-sans-jp/400.css";
import "@fontsource/noto-sans-kr/400.css";

const qrCache = new Map<string, { n: number; cells: [number, number][] }>();

function qrPath(value: string, x: number, y: number, size: number) {
  let m = qrCache.get(value);
  if (!m) {
    const qr = QRCode.create(value, { errorCorrectionLevel: "M" });
    const cells: [number, number][] = [];
    for (let r = 0; r < qr.modules.size; r++) for (let c = 0; c < qr.modules.size; c++) if (qr.modules.get(r, c)) cells.push([r, c]);
    m = { n: qr.modules.size, cells };
    if (qrCache.size > 200) qrCache.clear();
    qrCache.set(value, m);
  }
  const cell = size / m.n;
  const s = cell.toFixed(2);
  return m.cells.map(([r, c]) => `M${(x + c * cell).toFixed(2)} ${(y + r * cell).toFixed(2)}h${s}v${s}h-${s}z`).join("");
}

/** A near-complete circle whose midpoint (50% offset) is the arc apex: top for arched text, bottom for downward text. */
function arcPath(cx: number, cy: number, r: number, up: boolean) {
  const pt = (deg: number) => {
    const a = (deg * Math.PI) / 180;
    return `${(cx + r * Math.cos(a)).toFixed(2)} ${(cy + r * Math.sin(a)).toFixed(2)}`;
  };
  // arched: clockwise from just left of the bottom, over the top; downward: anticlockwise from just left of the top, under the bottom
  return up ? `M${pt(91)} A${r.toFixed(2)} ${r.toFixed(2)} 0 1 1 ${pt(89)}` : `M${pt(269)} A${r.toFixed(2)} ${r.toFixed(2)} 0 1 0 ${pt(271)}`;
}

/** Deterministic id: identical geometry always yields the identical path, so ids may repeat safely across SVGs. */
const arcPathId = (cx: number, cy: number, r: number, up: boolean) => `arc-${up ? "u" : "d"}-${Math.round(cx * 10)}-${Math.round(cy * 10)}-${Math.round(r * 10)}`;

/** Renders a text node with an optional blurred drop shadow behind it. */
function withShadow(key: React.Key, opacity: number | undefined, shadow: TextShadow | undefined, color: string, node: (fill: string, key?: string) => React.ReactNode) {
  if (!shadow) return <g key={key} opacity={opacity}>{node(color)}</g>;
  const blur = Math.max(0, shadow.blur);
  const fid = `tsb-${Math.round(blur * 10)}`;
  return (
    <g key={key} opacity={opacity}>
      {blur > 0 && (
        <defs>
          <filter id={fid} x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation={blur / 2} /></filter>
        </defs>
      )}
      <g transform={`translate(${shadow.dx.toFixed(2)} ${shadow.dy.toFixed(2)})`} opacity={shadow.opacity} filter={blur > 0 ? `url(#${fid})` : undefined}>{node(shadow.color, "s")}</g>
      {node(color, "t")}
    </g>
  );
}

/** Short deterministic id fragment: identical parameters produce identical defs, so repeats across SVGs are harmless. */
function hashKey(v: string) {
  let h = 2166136261;
  for (let i = 0; i < v.length; i++) h = Math.imul(h ^ v.charCodeAt(i), 16777619);
  return (h >>> 0).toString(36);
}

function renderEl(e: LayoutElement, i: number, defaultFont: string, han: HanScript): React.ReactNode {
  switch (e.k) {
    case "rect":
      return <rect key={i} x={e.x} y={e.y} width={e.w} height={e.h} rx={e.rx || undefined} fill={e.fill ?? "none"} stroke={e.stroke ?? undefined} strokeWidth={e.stroke ? e.sw : undefined} opacity={e.opacity} />;
    case "ellipse":
      return <ellipse key={i} cx={e.cx} cy={e.cy} rx={e.rx} ry={e.ry} fill={e.fill ?? "none"} stroke={e.stroke ?? undefined} strokeWidth={e.stroke ? e.sw : undefined} opacity={e.opacity} />;
    case "line":
      return <line key={i} x1={e.x1} y1={e.y1} x2={e.x2} y2={e.y2} stroke={e.stroke} strokeWidth={e.sw} opacity={e.opacity} />;
    case "circle":
      return <circle key={i} cx={e.cx} cy={e.cy} r={e.r} fill={e.fill ?? "none"} stroke={e.stroke} strokeWidth={e.sw} />;
    case "text": {
      const bold = e.bold ?? e.weight === "bold";
      const italic = e.italic ?? e.weight === "italic";
      const node = (fill: string, key?: string) => (
        <text key={key} x={e.x} y={e.y} fontSize={e.size} fill={fill} textAnchor={e.anchor} fontWeight={bold ? 700 : 400} fontStyle={italic ? "italic" : "normal"}
          letterSpacing={e.spacing} style={{ fontFamily: e.family ? preferHan(FONTS[e.family]?.css ?? defaultFont, han) : defaultFont, whiteSpace: "pre" }}>
          {e.text}
        </text>
      );
      return withShadow(i, e.opacity, e.shadow, e.color, node);
    }
    case "arcText": {
      const bold = e.bold ?? e.weight === "bold";
      const italic = e.italic ?? e.weight === "italic";
      const id = arcPathId(e.cx, e.cy, e.r, e.up);
      const node = (fill: string, key?: string) => (
        <text key={key} fontSize={e.size} fill={fill} fontWeight={bold ? 700 : 400} fontStyle={italic ? "italic" : "normal"} letterSpacing={e.spacing}
          style={{ fontFamily: e.family ? preferHan(FONTS[e.family]?.css ?? defaultFont, han) : defaultFont, whiteSpace: "pre" }}>
          <textPath href={`#${id}`} startOffset="50%" textAnchor="middle">{e.text}</textPath>
        </text>
      );
      return (
        <g key={i}>
          <defs><path id={id} d={arcPath(e.cx, e.cy, e.r, e.up)} /></defs>
          {withShadow("t", e.opacity, e.shadow, e.color, node)}
        </g>
      );
    }
    case "gradient": {
      const id = `bg-grad-${hashKey(JSON.stringify([e.type, e.stops, e.angle, e.w, e.h]))}`;
      const stops = e.stops.map(([o, c], j) => <stop key={j} offset={o} stopColor={c} />);
      const ax = gradientAxis(e.x, e.y, e.w, e.h, e.angle);
      return (
        <g key={i}>
          <defs>
            {e.type === "linear" ? (
              <linearGradient id={id} gradientUnits="userSpaceOnUse" x1={ax.x1} y1={ax.y1} x2={ax.x2} y2={ax.y2}>{stops}</linearGradient>
            ) : (
              <radialGradient id={id} cx="50%" cy="50%" r="50%">{stops}</radialGradient>
            )}
          </defs>
          <rect x={e.x} y={e.y} width={e.w} height={e.h} fill={`url(#${id})`} />
        </g>
      );
    }
    case "pattern": {
      const id = `bg-pat-${hashKey(JSON.stringify([e.kind, e.color, e.size]))}`;
      const sw = Math.max(0.4, e.size * 0.04);
      if (e.kind === "rings") {
        const rings = [];
        for (let r = e.size; r < Math.hypot(e.w, e.h) / 2; r += e.size) rings.push(r);
        return (
          <g key={i} opacity={e.opacity}>
            <defs><clipPath id={`${id}-clip`}><rect x={e.x} y={e.y} width={e.w} height={e.h} /></clipPath></defs>
            <g clipPath={`url(#${id}-clip)`}>{rings.map((r) => <circle key={r} cx={e.x + e.w / 2} cy={e.y + e.h / 2} r={r} fill="none" stroke={e.color} strokeWidth={sw} />)}</g>
          </g>
        );
      }
      const z = e.size;
      const tile =
        e.kind === "dots" ? <circle cx={z / 2} cy={z / 2} r={Math.max(0.6, z * 0.12)} fill={e.color} />
        : e.kind === "lines" ? <line x1={0} y1={z} x2={z} y2={z} stroke={e.color} strokeWidth={sw} />
        : e.kind === "grid" ? <path d={`M${z} 0 V${z} M0 ${z} H${z}`} stroke={e.color} strokeWidth={sw} fill="none" />
        : e.kind === "crosshatch" ? <path d={`M0 0 V${z} M0 0 H${z}`} stroke={e.color} strokeWidth={sw} fill="none" />
        : <line x1={0} y1={0} x2={0} y2={z} stroke={e.color} strokeWidth={sw} />;
      const rotate = e.kind === "diagonal" || e.kind === "crosshatch" ? "rotate(45)" : undefined;
      return (
        <g key={i} opacity={e.opacity}>
          <defs>
            <pattern id={id} width={z} height={z} patternUnits="userSpaceOnUse" patternTransform={rotate}>{tile}</pattern>
          </defs>
          <rect x={e.x} y={e.y} width={e.w} height={e.h} fill={`url(#${id})`} />
        </g>
      );
    }
    case "image":
      return <image key={i} href={e.src} x={e.x} y={e.y} width={e.w} height={e.h} opacity={e.opacity} preserveAspectRatio={e.fit === "cover" ? "xMidYMid slice" : "xMidYMid meet"} />;
    case "qr":
      return (
        <g key={i} opacity={e.opacity}>
          <rect x={e.x} y={e.y} width={e.size} height={e.size} fill={e.bg} />
          <path d={qrPath(e.value, e.x, e.y, e.size)} fill={e.fg} shapeRendering="crispEdges" />
        </g>
      );
    case "group":
      return <g key={i} transform={`rotate(${e.rotate} ${e.cx} ${e.cy})`}>{e.children.map((c, j) => renderEl(c, j, defaultFont, han))}</g>;
    case "watermark":
      return (
        <text key={i} x={e.w / 2} y={e.h / 2 + 30} fontSize={Math.min(e.w, e.h) * 0.185} fontWeight={700} fill={e.color} opacity={0.16} textAnchor="middle"
          transform={`rotate(-24 ${e.w / 2} ${e.h / 2})`} style={{ fontFamily: FONTS.sans.css }} letterSpacing={8}>
          {e.text}
        </text>
      );
  }
}

/** Renders a certificate as a crisp, scalable SVG using the shared layout engine. */
export function CertificateSvg({ design, data, className }: { design: TemplateDesign; data: RenderData; className?: string }) {
  const els = buildLayout(design, data);
  const { w, h } = pageSize(design);
  const texts = (list: LayoutElement[]): string => list.map((e) => (e.k === "group" ? texts(e.children) : "text" in e ? e.text : "")).join(" ");
  const han = hanScript(texts(els));
  const defaultFont = preferHan(FONTS[design.fontFamily]?.css ?? FONTS.serif.css, han);
  return (
    <svg viewBox={`0 0 ${w} ${h}`} xmlns="http://www.w3.org/2000/svg" className={className} style={{ fontFamily: defaultFont, display: "block", width: "100%", height: "auto" }}
      role="img" aria-label={`Certificate ${data.certificateNumber} for ${data.recipientName}`}>
      {els.map((e, i) => renderEl(e, i, defaultFont, han))}
    </svg>
  );
}
