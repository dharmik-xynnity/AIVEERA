import type { CanvasElement, Certificate, Organization, Plan, Recipient, TemplateDesign, User } from "@/lib/types";
import { elementLabel } from "@/lib/certificate/canvas-utils";

/**
 * Normalised "before / after" snapshots recorded in the audit trail.
 * Each snapshot captures every user-editable field so the audit log can show a complete, field-level comparison.
 * Binary content (images) is reduced to a size marker so the trail stays small but changes remain visible.
 */

const img = (v: string | null | undefined) => (v ? `image:${Math.round((v.length * 0.75) / 1024)}KB:${v.length % 997}` : null);
const r1 = (n: number | undefined) => (n === undefined ? undefined : Math.round(n * 10) / 10);

export function orgProfileSnapshot(o: Organization) {
  return {
    name: o.name,
    registrationNumber: o.registrationNumber || null,
    description: o.description || null,
    website: o.website || null,
    email: o.email || null,
    phone: o.phone || null,
    country: o.country || null,
    address: o.address || null,
    logo: img(o.logo),
  };
}

export function orgBrandingSnapshot(o: Organization) {
  return { ...o.branding, customDomain: o.customDomain, customDomainVerified: o.customDomainVerified };
}

export function orgNotificationSnapshot(o: Organization) {
  return { ...o.settings, reminderDays: [...o.settings.reminderDays] };
}

export function recipientSnapshot(r: Recipient) {
  return { name: r.name, email: r.email, phone: r.phone, externalId: r.externalId, department: r.department, program: r.program };
}

export function certificateDraftSnapshot(c: Certificate) {
  return {
    recipientName: c.recipientName,
    recipientEmail: c.recipientEmail,
    recipientExternalId: c.recipientExternalId,
    title: c.title,
    description: c.description,
    type: c.type,
    courseName: c.courseName,
    courseDuration: c.courseDuration,
    grade: c.grade,
    credentialLevel: c.credentialLevel,
    issuerName: c.issuerName,
    issuerDesignation: c.issuerDesignation,
    issuedAt: c.issuedAt,
    expiresAt: c.expiresAt,
    templateId: c.templateId,
    metadata: { ...c.metadata },
  };
}

export function planSnapshot(p: Plan) {
  return {
    name: p.name,
    description: p.description,
    priceMonthly: p.priceMonthly,
    priceYearly: p.priceYearly,
    certificateLimit: p.certificateLimit,
    staffLimit: p.staffLimit,
    aiCreditsMonthly: p.aiCreditsMonthly,
    features: [...p.features],
  };
}

export function userAccessSnapshot(u: User) {
  return { status: u.status, role: u.role, permissions: [...u.permissions], mfaEnabled: u.mfaEnabled, organizationId: u.organizationId };
}

function elementSnapshot(e: CanvasElement) {
  const base: Record<string, unknown> = {
    type: e.type,
    position: `${Math.round(e.x)}, ${Math.round(e.y)}`,
    size: `${Math.round(e.w)} × ${Math.round(e.h)}`,
    rotation: e.rotation ? `${r1(e.rotation)}°` : undefined,
    opacity: e.opacity !== 1 ? `${Math.round(e.opacity * 100)}%` : undefined,
    hidden: e.hidden || undefined,
    locked: e.locked || undefined,
  };
  if (e.type === "text") Object.assign(base, { text: e.text, font: e.font, fontSize: r1(e.fontSize), bold: e.bold || undefined, italic: e.italic || undefined, color: e.color, align: e.align, uppercase: e.uppercase || undefined, autoFit: e.autoFit || undefined });
  if (e.type === "rect" || e.type === "ellipse") Object.assign(base, { fill: e.fill ?? undefined, stroke: e.stroke ?? undefined, strokeWidth: e.stroke ? r1(e.strokeWidth) : undefined, radius: e.radius || undefined });
  if (e.type === "line") Object.assign(base, { stroke: e.stroke, strokeWidth: r1(e.strokeWidth) });
  if (e.type === "qr") Object.assign(base, { fg: e.fg, bg: e.bg });
  if (e.type === "seal") Object.assign(base, { fill: e.fill, color: e.color, text: e.text, subtext: e.subtext });
  if (e.type === "image") Object.assign(base, { image: img(e.src), fit: e.fit });
  for (const k of Object.keys(base)) if (base[k] === undefined) delete base[k];
  return base;
}

/** Template snapshot including an element-by-element view of the design, so edits show up as precise field changes. */
export function templateSnapshot(t: { name: string; type: string; description: string; status?: string; design: TemplateDesign }) {
  const c = t.design.canvas;
  const elements: Record<string, unknown> = {};
  if (c) {
    const seen = new Map<string, number>();
    for (const e of c.elements) {
      const base = elementLabel(e).replace(/\s+/g, " ").slice(0, 40);
      const n = (seen.get(base) ?? 0) + 1;
      seen.set(base, n);
      elements[`${base}${n > 1 ? ` (${n})` : ""} · ${e.id.slice(0, 4)}`] = elementSnapshot(e);
    }
  }
  return {
    name: t.name,
    type: t.type,
    description: t.description || null,
    status: t.status,
    pageSize: c ? `${c.width} × ${c.height} pt` : "842 × 595 pt",
    background: c ? c.background : t.design.backgroundColor,
    backgroundImage: img(c ? c.backgroundImage : t.design.backgroundImage),
    elementCount: c ? c.elements.length : undefined,
    elements: c ? elements : undefined,
  };
}
