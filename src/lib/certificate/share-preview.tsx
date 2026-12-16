import fs from "node:fs/promises";
import path from "node:path";
import { ImageResponse } from "next/og";
import type { Metadata } from "next";
import { getDb } from "@/lib/db/store";
import { effectiveStatus, isIssued } from "@/lib/certificate/status";
import { formatDate } from "@/lib/utils";
import type { EffectiveStatus } from "@/lib/types";

/**
 * Link previews for a shared certificate (LinkedIn, and any site that reads Open Graph tags): the page title and
 * description, and a 1200×630 image with the recipient, achievement, issuer and live status.
 *
 * Built from the stored record only: reading a preview never counts as a verification, and drafts or unknown ids get
 * the generic AIVEERA preview. Everything shown is already public on the verification page.
 */

export const PREVIEW_SIZE = { width: 1200, height: 630 };

interface Preview {
  recipient: string;
  title: string;
  organization: string;
  issuedAt: string;
  expiresAt: string | null;
  number: string;
  status: EffectiveStatus;
}

async function previewOf(id: string): Promise<Preview | null> {
  const db = await getDb();
  const c = db.certificates.find((x) => x.certificateNumber === id.toUpperCase());
  if (!c || !isIssued(c)) return null;
  const org = db.organizations.find((o) => o.id === c.organizationId);
  if (!org) return null;
  return { recipient: c.recipientName, title: c.title, organization: org.name, issuedAt: c.issuedAt, expiresAt: c.expiresAt, number: c.certificateNumber, status: effectiveStatus(c) };
}

const STATUS: Partial<Record<EffectiveStatus, { label: string; color: string; bg: string }>> = {
  valid: { label: "VERIFIED CERTIFICATE", color: "#34d399", bg: "rgba(16,185,129,0.16)" },
  expired: { label: "EXPIRED", color: "#fbbf24", bg: "rgba(245,158,11,0.16)" },
  revoked: { label: "REVOKED", color: "#f87171", bg: "rgba(239,68,68,0.16)" },
  suspended: { label: "SUSPENDED", color: "#fbbf24", bg: "rgba(245,158,11,0.16)" },
  replaced: { label: "REPLACED", color: "#c4b5fd", bg: "rgba(139,92,246,0.18)" },
};

/** The description shown under the title: what it is, who issued it, and its status in words. */
export function previewDescription(p: Preview) {
  const issued = `Issued by ${p.organization} on ${formatDate(p.issuedAt, true)}`;
  switch (p.status) {
    case "valid":
      return `${issued}. Verified on AIVEERA: tamper-evident and checkable by anyone.`;
    case "expired":
      return `${issued}, expired ${p.expiresAt ? formatDate(p.expiresAt, true) : ""}. See its full record on AIVEERA.`.replace(" .", ".");
    case "revoked":
      return `${issued}. This certificate has been revoked by the issuer.`;
    case "suspended":
      return `${issued}. This certificate is suspended by the issuer.`;
    case "replaced":
      return `${issued}. This certificate has been replaced by a newer one.`;
    default:
      return `${issued}.`;
  }
}

/**
 * Page metadata for a certificate page (/verify/…, /c/…). The preview image comes from the segment's
 * opengraph-image route; noindex keeps certificates out of search engines while still allowing link previews.
 */
export async function certificatePageMetadata(id: string, fallbackTitle: string): Promise<Metadata> {
  const p = await previewOf(id);
  if (!p) return { title: fallbackTitle, robots: { index: false } };
  const title = `${p.recipient} · ${p.title}`;
  const description = previewDescription(p);
  return {
    title,
    description,
    robots: { index: false },
    openGraph: { title, description, type: "website", siteName: "AIVEERA" },
    twitter: { card: "summary_large_image", title, description },
  };
}

/** Fonts for the image: Latin plus the Indian scripts the console supports, so names render in their own script. */
async function fonts() {
  const dir = path.join(process.cwd(), "node_modules", "@fontsource");
  const files: [string, string, 400 | 700][] = [
    ["Noto Sans", "noto-sans/files/noto-sans-latin-400-normal.woff", 400],
    ["Noto Sans", "noto-sans/files/noto-sans-latin-700-normal.woff", 700],
    ["Noto Sans Devanagari", "noto-sans-devanagari/files/noto-sans-devanagari-devanagari-400-normal.woff", 400],
    ["Noto Sans Gujarati", "noto-sans-gujarati/files/noto-sans-gujarati-gujarati-400-normal.woff", 400],
    ["Noto Sans Gujarati", "noto-sans-gujarati/files/noto-sans-gujarati-gujarati-700-normal.woff", 700],
  ];
  const loaded = await Promise.all(files.map(async ([name, file, weight]) => {
    try {
      return { name, data: await fs.readFile(path.join(dir, file)), weight, style: "normal" as const };
    } catch {
      return null; // a missing font falls back to the built-in one
    }
  }));
  return loaded.filter((f) => f !== null);
}

async function logoDataUrl() {
  try {
    return `data:image/png;base64,${(await fs.readFile(path.join(process.cwd(), "public", "brand", "aivira-logo-dark.png"))).toString("base64")}`;
  } catch {
    return null;
  }
}

const FONT = "'Noto Sans', 'Noto Sans Devanagari', 'Noto Sans Gujarati'";

/** Long text shrinks so a long name or title still fits on the card. */
const fit = (text: string, base: number, from: number) => (text.length <= from ? base : Math.max(Math.round(base * 0.62), Math.round((base * from) / text.length)));

export async function certificatePreviewImage(id: string) {
  const [p, font, logo] = await Promise.all([previewOf(id), fonts(), logoDataUrl()]);
  const status = p ? STATUS[p.status] : undefined;
  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", flexDirection: "column", background: "linear-gradient(135deg, #081534 0%, #0d1d44 55%, #10306e 100%)", color: "white", fontFamily: FONT, padding: "56px 64px", position: "relative" }}>
        {/* glow and a faint grid, like the site's hero */}
        <div style={{ position: "absolute", top: -160, right: -120, width: 520, height: 520, borderRadius: 9999, background: "radial-gradient(circle, rgba(59,114,244,0.45), rgba(59,114,244,0) 70%)", display: "flex" }} />
        <div style={{ position: "absolute", bottom: -200, left: 180, width: 520, height: 520, borderRadius: 9999, background: "radial-gradient(circle, rgba(34,211,238,0.22), rgba(34,211,238,0) 70%)", display: "flex" }} />

        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          {logo ? <img src={logo} height={46} alt="" style={{ height: 46 }} /> : <div style={{ fontSize: 34, fontWeight: 700, display: "flex" }}>AIVEERA</div>}
          <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-end", gap: 12 }}>
            {status && (
              <div style={{ display: "flex", alignItems: "center", gap: 10, padding: "10px 20px", borderRadius: 9999, background: status.bg, border: `2px solid ${status.color}`, color: status.color, fontSize: 22, fontWeight: 700, letterSpacing: 2 }}>
                <div style={{ width: 12, height: 12, borderRadius: 9999, background: status.color, display: "flex" }} />
                {status.label}
              </div>
            )}
            {p && <div style={{ fontSize: 20, color: "#94a3b8", letterSpacing: 1, display: "flex" }}>{p.number}</div>}
          </div>
        </div>

        {p ? (
          <div style={{ display: "flex", flexDirection: "column", marginTop: 64, flexGrow: 1 }}>
            <div style={{ fontSize: 26, color: "#93b9fd", display: "flex" }}>Awarded to</div>
            <div style={{ fontSize: fit(p.recipient, 72, 22), fontWeight: 700, lineHeight: 1.1, marginTop: 8, display: "flex" }}>{p.recipient}</div>
            <div style={{ fontSize: fit(p.title, 40, 46), color: "#e2e8f0", marginTop: 18, lineHeight: 1.25, display: "flex", maxWidth: 1000 }}>{p.title}</div>
          </div>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", marginTop: 90, flexGrow: 1 }}>
            <div style={{ fontSize: 64, fontWeight: 700, display: "flex" }}>Certificate verification</div>
            <div style={{ fontSize: 30, color: "#cbd5e1", marginTop: 16, display: "flex" }}>Verify. Trust. Certify.</div>
          </div>
        )}

        {p && (
          <div style={{ display: "flex", borderTop: "2px solid rgba(255,255,255,0.12)", paddingTop: 26 }}>
            <div style={{ display: "flex", gap: 56 }}>
              {[["Issued by", p.organization], ["Issued", formatDate(p.issuedAt, true)], ...(p.expiresAt ? [[p.status === "expired" ? "Expired" : "Valid until", formatDate(p.expiresAt, true)]] : [])].map(([label, value]) => (
                <div key={label} style={{ display: "flex", flexDirection: "column" }}>
                  <div style={{ fontSize: 18, color: "#93b9fd", letterSpacing: 1, display: "flex" }}>{label!.toUpperCase()}</div>
                  <div style={{ fontSize: label === "Issued by" ? fit(value!, 26, 30) : 26, fontWeight: 700, marginTop: 6, display: "flex", maxWidth: 520 }}>{value}</div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    ),
    { ...PREVIEW_SIZE, fonts: font.length ? font : undefined, headers: { "Cache-Control": "public, max-age=300, s-maxage=300" } },
  );
}
