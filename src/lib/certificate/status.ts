import type { Certificate, EffectiveStatus } from "@/lib/types";

/** Business rule §11/§38.6: expiration is derived automatically from the expiry date. */
export function effectiveStatus(cert: Pick<Certificate, "status" | "expiresAt">, now = new Date()): EffectiveStatus {
  switch (cert.status) {
    case "draft":
      return "draft";
    case "pending_approval":
      return "pending_approval";
    case "scheduled":
      return "scheduled";
    case "pending_signatures":
      return "pending_signatures";
    case "revoked":
      return "revoked";
    case "suspended":
      return "suspended";
    case "replaced":
      return "replaced";
    case "invalid":
      return "invalid";
    case "issued": {
      if (cert.expiresAt) {
        const today = now.toISOString().slice(0, 10);
        if (cert.expiresAt < today) return "expired";
      }
      return "valid";
    }
  }
}

/** True once a certificate has been issued (sealed): not a draft, pending approval, pending signatures (AV-77), or scheduled (AV-76). */
export function isIssued(cert: Pick<Certificate, "status">) {
  return !isUnissued(cert.status);
}

/** Statuses of a certificate that is not sealed yet. */
export function isUnissued(status: Certificate["status"] | string) {
  return status === "draft" || status === "pending_approval" || status === "pending_signatures" || status === "scheduled";
}

export const STATUS_META: Record<EffectiveStatus | "not_found", { label: string; tone: "green" | "amber" | "red" | "slate" | "blue" | "violet" }> = {
  draft: { label: "Draft", tone: "slate" },
  pending_approval: { label: "Pending approval", tone: "blue" },
  scheduled: { label: "Scheduled", tone: "blue" },
  pending_signatures: { label: "Awaiting signatures", tone: "blue" },
  valid: { label: "Valid", tone: "green" },
  expired: { label: "Expired", tone: "amber" },
  revoked: { label: "Revoked", tone: "red" },
  suspended: { label: "Suspended", tone: "amber" },
  replaced: { label: "Replaced", tone: "violet" },
  invalid: { label: "Invalid", tone: "red" },
  not_found: { label: "Not found", tone: "red" },
};
