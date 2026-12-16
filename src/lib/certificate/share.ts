import type { EffectiveStatus } from "@/lib/types";

/**
 * LinkedIn "Add license or certification" link for a certificate (share panel and recipient portal). LinkedIn opens
 * its form with these fields filled in; the person reviews it and saves it to their profile. Nothing is posted for them.
 * https://addtoprofile.linkedin.com — fields: name, organizationName, issue/expiration year and month, certUrl, certId.
 */
export function linkedInAddToProfileUrl(c: { title: string; organization: string; issuedAt: string; expiresAt?: string | null; verificationUrl: string; certificateNumber: string }) {
  const url = new URL("https://www.linkedin.com/profile/add");
  url.searchParams.set("startTask", "CERTIFICATION_NAME");
  url.searchParams.set("name", c.title);
  url.searchParams.set("organizationName", c.organization);
  url.searchParams.set("issueYear", c.issuedAt.slice(0, 4));
  url.searchParams.set("issueMonth", String(Number(c.issuedAt.slice(5, 7))));
  // without these LinkedIn shows the credential as never expiring
  if (c.expiresAt && /^\d{4}-\d{2}/.test(c.expiresAt)) {
    url.searchParams.set("expirationYear", c.expiresAt.slice(0, 4));
    url.searchParams.set("expirationMonth", String(Number(c.expiresAt.slice(5, 7))));
  }
  url.searchParams.set("certUrl", c.verificationUrl);
  url.searchParams.set("certId", c.certificateNumber);
  return url.toString();
}

/**
 * Whether a certificate may be shared to LinkedIn. Valid and expired ones may (LinkedIn shows the expiry); a revoked,
 * suspended or replaced one may not, since it no longer stands for the achievement (the replacement should be shared).
 */
export function canShareToLinkedIn(status: EffectiveStatus) {
  return status === "valid" || status === "expired";
}
