"use client";

import { useTr } from "#tr";
import { useState } from "react";
import { Award, FileJson, KeyRound } from "lucide-react";
import { bakePng } from "@/lib/credentials/bake";

const familyNames = (list: string) => list.split(",").map((f) => f.trim().replace(/^["']|["']$/g, "")).filter(Boolean);

/** True when a CSS unicode-range (e.g. "U+0000-00FF, U+0131") covers any of the code points. */
function rangeCovers(range: string, codePoints: number[]) {
  if (!range.trim()) return true;
  return range.split(",").some((part) => {
    const [a, b] = part.trim().replace(/^U\+/i, "").split("-");
    const lo = parseInt(a.replace(/\?/g, "0"), 16);
    const hi = b ? parseInt(b, 16) : parseInt(a.replace(/\?/g, "F"), 16);
    return codePoints.some((cp) => cp >= lo && cp <= hi);
  });
}

const fontCache = new Map<string, Promise<string>>();
function fontDataUrl(url: string) {
  let cached = fontCache.get(url);
  if (!cached) {
    cached = fetch(url).then((r) => r.blob()).then((blob) => new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(blob);
    }));
    fontCache.set(url, cached);
  }
  return cached;
}

/**
 * An SVG drawn as an image cannot load the page's web fonts, so the faces the artwork uses are embedded as data URLs:
 * each text element's own font, plus its fallbacks only for characters outside Latin. Only faces whose unicode-range
 * covers characters on the badge are included.
 */
async function embeddedFontCss(svg: SVGSVGElement) {
  const wanted = new Map<string, Set<number>>();
  const want = (family: string, text: string) => {
    const set = wanted.get(family) ?? new Set<number>();
    for (const ch of text) set.add(ch.codePointAt(0)!);
    wanted.set(family, set);
  };
  svg.querySelectorAll("text").forEach((el) => {
    const text = el.textContent ?? "";
    if (!text.trim()) return;
    const [primary, ...fallbacks] = familyNames(getComputedStyle(el).fontFamily);
    if (primary) want(primary, text);
    const nonLatin = [...text].filter((ch) => ch.codePointAt(0)! > 0x24f).join("");
    if (nonLatin) for (const f of fallbacks) want(f, nonLatin);
  });
  const rules: Promise<string>[] = [];
  for (const sheet of Array.from(document.styleSheets)) {
    let cssRules: CSSRuleList;
    try { cssRules = sheet.cssRules; } catch { continue; }
    for (const rule of Array.from(cssRules)) {
      if (!(rule instanceof CSSFontFaceRule)) continue;
      const family = familyNames(rule.style.getPropertyValue("font-family"))[0];
      const codePoints = family ? wanted.get(family) : undefined;
      if (!codePoints || !rangeCovers(rule.style.getPropertyValue("unicode-range"), [...codePoints])) continue;
      const src = /url\(["']?([^"')]+)["']?\)/.exec(rule.style.getPropertyValue("src"))?.[1];
      if (!src) continue;
      const url = new URL(src, sheet.href ?? location.href).href;
      const descriptors = ["font-style", "font-weight", "unicode-range"]
        .map((p) => [p, rule.style.getPropertyValue(p)] as const).filter(([, v]) => v).map(([p, v]) => `${p}:${v};`).join("");
      rules.push(fontDataUrl(url).then((data) => `@font-face{font-family:"${family}";src:url(${data});${descriptors}}`).catch(() => ""));
    }
  }
  return (await Promise.all(rules)).join("\n");
}

/** Draws the certificate artwork (the SVG inside #artworkId) to a PNG of about `size` pixels on its longer side. */
async function artworkPng(artworkId: string, size = 1024): Promise<Uint8Array> {
  const svg = document.querySelector<SVGSVGElement>(`#${artworkId} svg`);
  if (!svg) throw new Error("Artwork not found");
  const [, , w, h] = (svg.getAttribute("viewBox") ?? "0 0 700 700").split(/\s+/).map(Number);
  const scale = size / Math.max(w, h);
  const clone = svg.cloneNode(true) as SVGSVGElement;
  clone.setAttribute("width", String(Math.round(w * scale)));
  clone.setAttribute("height", String(Math.round(h * scale)));
  const fontCss = await embeddedFontCss(svg);
  if (fontCss) {
    const style = document.createElementNS("http://www.w3.org/2000/svg", "style");
    style.textContent = fontCss;
    clone.insertBefore(style, clone.firstChild);
  }
  const url = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(clone)], { type: "image/svg+xml" }));
  try {
    const img = new Image();
    await new Promise<void>((resolve, reject) => { img.onload = () => resolve(); img.onerror = () => reject(new Error("Could not draw the badge image")); img.src = url; });
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(w * scale);
    canvas.height = Math.round(h * scale);
    const ctx = canvas.getContext("2d")!;
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
    if (!blob) throw new Error("Could not draw the badge image");
    return new Uint8Array(await blob.arrayBuffer());
  } finally {
    URL.revokeObjectURL(url);
  }
}

function save(bytes: Uint8Array, filename: string) {
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: "image/png" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * Open Badges 3.0 downloads for an issued certificate: the credential JSON, the signed VC-JWT and, for badge
 * (square) designs, a PNG with the signed credential baked in.
 */
export function OpenBadgeDownloads({ certificateNumber, badge, artworkId = "certificate-artwork", className = "" }: {
  certificateNumber: string;
  badge: boolean;
  artworkId?: string;
  className?: string;
}) {
  const tr = useTr();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const base = `/api/credentials/${certificateNumber}`;
  const bake = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`${base}?format=jwt`);
      if (!res.ok) throw new Error(res.status === 403 ? "Open Badges credentials require the Business plan or higher." : "The credential could not be loaded.");
      const jwt = (await res.text()).trim();
      save(bakePng(await artworkPng(artworkId), jwt), `${certificateNumber}-badge.png`);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className={className}>
      <div className="flex flex-wrap gap-2">
        <a href={`${base}?download=1`} className="btn-secondary btn-sm" title={tr("Open Badges 3.0 credential (W3C Verifiable Credential)")}><FileJson className="h-4 w-4" />{" "}{tr("Download Open Badge (JSON)")}</a>
        <a href={`${base}?format=jwt&download=1`} className="btn-secondary btn-sm" title={tr("Signed credential (VC-JWT) for wallets and validators")}><KeyRound className="h-4 w-4" />{" "}{tr("Signed credential (VC-JWT)")}</a>
        {badge && <button type="button" className="btn-secondary btn-sm" disabled={busy} onClick={bake}><Award className="h-4 w-4" />{" "}{tr("Download baked badge (PNG)")}</button>}
      </div>
      {error && <p className="mt-2 text-xs text-red-600">{tr.message(error)}</p>}
    </div>
  );
}
