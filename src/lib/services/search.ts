import type { Certificate, Database } from "@/lib/types";
import { effectiveStatus } from "@/lib/certificate/status";

export interface CertificateFilters {
  q?: string;
  status?: string;
  type?: string;
  issuedFrom?: string;
  issuedTo?: string;
  expiresFrom?: string;
  expiresTo?: string;
  org?: string;
  sort?: string;
  batch?: string;
  recipient?: string;
}

/** Certificate search (SRS §25): ID, recipient name/email, type, status, issue & expiry ranges. */
export function filterCertificates(db: Database, orgId: string | null, f: CertificateFilters): Certificate[] {
  const q = f.q?.trim().toLowerCase();
  let list = db.certificates.filter((c) => {
    if (orgId && c.organizationId !== orgId) return false;
    if (f.org && c.organizationId !== f.org) return false;
    if (f.batch && c.batchId !== f.batch) return false;
    if (f.recipient && c.recipientId !== f.recipient) return false;
    if (q) {
      const hay = `${c.certificateNumber} ${c.recipientName} ${c.recipientEmail ?? ""} ${c.title} ${c.recipientExternalId ?? ""}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    if (f.status && effectiveStatus(c) !== f.status) return false;
    if (f.type && c.type !== f.type) return false;
    if (f.issuedFrom && c.issuedAt < f.issuedFrom) return false;
    if (f.issuedTo && c.issuedAt > f.issuedTo) return false;
    if (f.expiresFrom && (!c.expiresAt || c.expiresAt < f.expiresFrom)) return false;
    if (f.expiresTo && (!c.expiresAt || c.expiresAt > f.expiresTo)) return false;
    return true;
  });
  const sort = f.sort ?? "created_desc";
  const cmp: Record<string, (a: Certificate, b: Certificate) => number> = {
    created_desc: (a, b) => (a.createdAt < b.createdAt ? 1 : -1),
    created_asc: (a, b) => (a.createdAt > b.createdAt ? 1 : -1),
    issued_desc: (a, b) => (a.issuedAt < b.issuedAt ? 1 : -1),
    verifications: (a, b) => b.verificationCount - a.verificationCount,
    name: (a, b) => a.recipientName.localeCompare(b.recipientName),
  };
  list = [...list].sort(cmp[sort] ?? cmp.created_desc);
  return list;
}

export function filtersFromParams(sp: Record<string, string | undefined>): CertificateFilters {
  const pick = (k: string) => (sp[k] ? String(sp[k]) : undefined);
  return {
    q: pick("q"), status: pick("status"), type: pick("type"), issuedFrom: pick("issuedFrom"), issuedTo: pick("issuedTo"),
    expiresFrom: pick("expiresFrom"), expiresTo: pick("expiresTo"), org: pick("org"), sort: pick("sort"), batch: pick("batch"), recipient: pick("recipient"),
  };
}
