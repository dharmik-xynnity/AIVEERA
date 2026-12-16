import type { Certificate, Organization } from "@/lib/types";
import { effectiveStatus, isUnissued } from "./status";
import type { RenderData } from "./layout";

export function toRenderData(cert: Certificate, org: Pick<Organization, "name" | "logo">, withWatermark = true): RenderData {
  const status = effectiveStatus(cert);
  let watermark: string | null = null;
  if (withWatermark) {
    if (isUnissued(status)) watermark = "DRAFT";
    else if (status === "revoked") watermark = "REVOKED";
    else if (status === "replaced") watermark = "REPLACED";
    else if (status === "suspended") watermark = "SUSPENDED";
    else if (status === "invalid") watermark = "INVALID";
  }
  return {
    certificateNumber: cert.certificateNumber,
    recipientName: cert.recipientName,
    title: cert.title,
    description: cert.description,
    courseName: cert.courseName,
    courseDuration: cert.courseDuration,
    grade: cert.grade,
    credentialLevel: cert.credentialLevel,
    issuedAt: cert.issuedAt,
    expiresAt: cert.expiresAt,
    issuerName: cert.issuerName,
    issuerDesignation: cert.issuerDesignation,
    organizationName: org.name,
    organizationLogo: org.logo,
    verificationUrl: `${cert.verificationUrl}?s=qr`,
    watermark,
    signatures: signatureSlots(cert),
  };
}

/** What each signature slot of the design shows: the signatory and, once signed, their signature (AV-77). */
export function signatureSlots(cert: Pick<Certificate, "signatures">): RenderData["signatures"] {
  const slots: NonNullable<RenderData["signatures"]> = {};
  for (const s of cert.signatures ?? []) {
    for (const slotId of s.slotIds) slots[slotId] = { name: s.name, designation: s.designation, image: s.status === "signed" ? s.image : null };
  }
  return slots;
}
