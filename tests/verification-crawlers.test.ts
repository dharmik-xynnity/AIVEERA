import { beforeEach, describe, expect, it, vi } from "vitest";
import { makeCertificate, makeDb, makeOrg } from "./fixtures";

const db = makeDb({ organizations: [makeOrg("org_1")], certificates: [makeCertificate("cert_1", "org_1", "CERT-2026-AB12CD34")] });
const recordVerification = vi.fn();
const dispatchWebhook = vi.fn();

vi.mock("@/lib/db/store", () => ({ getDb: async () => db }));
vi.mock("@/lib/db/logs", () => ({ recentMisses: async () => 0, recordVerification: (...a: unknown[]) => recordVerification(...a) }));
vi.mock("@/lib/security", () => ({ rateLimit: async () => ({ allowed: true }) }));
vi.mock("@/lib/services/webhooks", () => ({ dispatchWebhook: (...a: unknown[]) => dispatchWebhook(...a) }));
vi.mock("@/lib/certificate/integrity", () => ({ checkIntegrity: () => ({ intact: true }) }));

import { verifyCertificate } from "@/lib/services/verification";

const client = (device: "desktop" | "bot", userAgent: string) => ({ ip: "203.0.113.5", ipAnonymized: "203.0.113.0", userAgent, country: "IN", device });

describe("verification and link-preview crawlers", () => {
  beforeEach(() => {
    recordVerification.mockReset();
    dispatchWebhook.mockReset();
  });

  it("shows the result to a crawler without recording a verification or sending a webhook", async () => {
    const outcome = await verifyCertificate("CERT-2026-AB12CD34", "url", client("bot", "LinkedInBot/1.0"));
    expect(outcome.certificate?.id).toBe("cert_1");
    expect(recordVerification).not.toHaveBeenCalled();
    expect(dispatchWebhook).not.toHaveBeenCalled();
  });

  it("does not count a crawler's lookup of an unknown id as a failed lookup", async () => {
    await verifyCertificate("CERT-2026-ZZZZZZZZ", "url", client("bot", "LinkedInBot/1.0"));
    expect(recordVerification).not.toHaveBeenCalled();
  });

  it("still records people and API calls", async () => {
    await verifyCertificate("CERT-2026-AB12CD34", "qr", client("desktop", "Mozilla/5.0"));
    expect(recordVerification).toHaveBeenCalledTimes(1);
    expect(dispatchWebhook).toHaveBeenCalledTimes(1);
    // API keys often come from scripts with tool user agents: they are verifications all the same
    await verifyCertificate("CERT-2026-AB12CD34", "api", client("bot", "curl/8.4"));
    expect(recordVerification).toHaveBeenCalledTimes(2);
  });
});
