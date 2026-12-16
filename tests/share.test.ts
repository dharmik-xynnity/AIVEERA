import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db/store", () => ({ getDb: vi.fn() }));

import { canShareToLinkedIn, linkedInAddToProfileUrl } from "@/lib/certificate/share";
import { previewDescription } from "@/lib/certificate/share-preview";

const cert = { title: "Advanced Data Analytics", organization: "ABC Training Institute", issuedAt: "2026-03-05", verificationUrl: "https://aiveera.io/verify/CERT-2026-AB12CD34", certificateNumber: "CERT-2026-AB12CD34" };

describe("LinkedIn sharing", () => {
  it("fills LinkedIn's certification form", () => {
    const url = new URL(linkedInAddToProfileUrl(cert));
    expect(url.origin + url.pathname).toBe("https://www.linkedin.com/profile/add");
    expect(Object.fromEntries(url.searchParams)).toEqual({
      startTask: "CERTIFICATION_NAME", name: cert.title, organizationName: cert.organization, issueYear: "2026", issueMonth: "3",
      certUrl: cert.verificationUrl, certId: cert.certificateNumber,
    });
  });

  it("sends the expiry date when the certificate has one", () => {
    const url = new URL(linkedInAddToProfileUrl({ ...cert, expiresAt: "2028-11-30" }));
    expect(url.searchParams.get("expirationYear")).toBe("2028");
    expect(url.searchParams.get("expirationMonth")).toBe("11");
    expect(new URL(linkedInAddToProfileUrl({ ...cert, expiresAt: null })).searchParams.has("expirationYear")).toBe(false);
  });

  it("allows sharing valid and expired certificates only", () => {
    expect(canShareToLinkedIn("valid")).toBe(true);
    expect(canShareToLinkedIn("expired")).toBe(true);
    for (const s of ["revoked", "suspended", "replaced", "invalid", "draft"] as const) expect(canShareToLinkedIn(s)).toBe(false);
  });

  it("describes the certificate's status in the link preview", () => {
    const base = { recipient: "Riya Kapoor", title: cert.title, organization: cert.organization, issuedAt: cert.issuedAt, expiresAt: null, number: cert.certificateNumber };
    expect(previewDescription({ ...base, status: "valid" })).toMatch(/^Issued by ABC Training Institute on .+\. Verified on AIVEERA/);
    expect(previewDescription({ ...base, status: "revoked" })).toMatch(/has been revoked/);
    expect(previewDescription({ ...base, status: "expired", expiresAt: "2026-06-01" })).toMatch(/expired .+2026\./);
  });
});
