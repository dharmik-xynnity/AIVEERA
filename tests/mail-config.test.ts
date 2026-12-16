import { describe, expect, it } from "vitest";
import {
  activeMailTransport,
  getMailConfig,
  isSesReady,
  maskEmail,
  sanitizeAwsRegion,
} from "@/lib/services/mail-config";
import { findValidToken, issueToken } from "@/lib/auth/tokens";
import { renderEmail } from "@/lib/services/mail";
import { DEFAULT_EMAIL_TEMPLATES, DEFAULT_SETTINGS } from "@/lib/defaults";
import { makeDb } from "./fixtures";

describe("mail config (AWS SES v2 + SMTP + outbox)", () => {
  it("sanitizes AWS region strings with stray braces or URL encoding", () => {
    expect(sanitizeAwsRegion("ap-southeast-2")).toBe("ap-southeast-2");
    expect(sanitizeAwsRegion(" {us-east-1}%7D ")).toBe("us-east-1");
    expect(sanitizeAwsRegion("us-west-2%7d")).toBe("us-west-2");
    expect(sanitizeAwsRegion("   ")).toBeNull();
    expect(sanitizeAwsRegion(undefined)).toBeNull();
  });

  it("falls back to AWS_REGION and then us-east-2", () => {
    expect(getMailConfig({}).region).toBe("us-east-2");
    expect(getMailConfig({ AWS_REGION: "eu-west-1" }).region).toBe("eu-west-1");
    expect(
      getMailConfig({ AIVEERA_MAIL_AWS_REGION: "ap-southeast-2", AWS_REGION: "eu-west-1" }).region,
    ).toBe("ap-southeast-2");
  });

  it("requires static credentials only when authMode=static", () => {
    const defaultCfg = getMailConfig({
      AIVEERA_MAIL_ENABLED: "true",
      AIVEERA_MAIL_AUTH_MODE: "default",
    });
    expect(isSesReady(defaultCfg)).toBe(true);

    const missingStatic = getMailConfig({
      AIVEERA_MAIL_ENABLED: "true",
      AIVEERA_MAIL_AUTH_MODE: "static",
      AIVEERA_SES_ACCESS_KEY_ID: "AKIA_TEST",
    });
    expect(isSesReady(missingStatic)).toBe(false);

    const fullStatic = getMailConfig({
      AIVEERA_MAIL_ENABLED: "true",
      AIVEERA_MAIL_AUTH_MODE: "static",
      AIVEERA_SES_ACCESS_KEY_ID: "AKIA_TEST",
      AIVEERA_SES_SECRET_ACCESS_KEY: "SECRET_TEST",
    });
    expect(isSesReady(fullStatic)).toBe(true);
  });

  it("selects transport in priority order: ses -> smtp -> outbox", () => {
    expect(activeMailTransport({})).toBe("outbox");
    expect(activeMailTransport({ SMTP_HOST: "smtp.example.com" })).toBe("smtp");
    expect(
      activeMailTransport({
        AIVEERA_MAIL_ENABLED: "true",
        SMTP_HOST: "smtp.example.com",
      }),
    ).toBe("ses");
  });

  it("still reads the earlier AIVIRA_ names when the AIVEERA_ ones are not set", () => {
    expect(activeMailTransport({ AIVIRA_MAIL_ENABLED: "true" })).toBe("ses");
    expect(getMailConfig({ AIVIRA_MAIL_AWS_REGION: "ap-south-1" }).region).toBe("ap-south-1");
    expect(getMailConfig({ AIVEERA_MAIL_AWS_REGION: "eu-west-1", AIVIRA_MAIL_AWS_REGION: "ap-south-1" }).region).toBe("eu-west-1");
  });

  it("is off by default, so a fresh install captures email in the outbox", () => {
    expect(getMailConfig({}).enabled).toBe(false);
    expect(activeMailTransport({ AIVEERA_MAIL_ENABLED: "false", AIVEERA_MAIL_AWS_PROFILE: "" })).toBe("outbox");
  });

  it("masks email addresses for logs", () => {
    expect(maskEmail("alice@example.com")).toBe("a***@example.com");
    expect(maskEmail("a@example.com")).toBe("***@example.com");
    expect(maskEmail("invalid")).toBe("***");
  });
});

describe("email verification tokens", () => {
  it("issues a single-use 24h email_verify token and invalidates prior unused ones", () => {
    const db = makeDb();
    const t1 = issueToken(db, "usr_1", "email_verify", 24);
    const t2 = issueToken(db, "usr_1", "email_verify", 24);

    expect(findValidToken(db, t1, "email_verify")).toBeNull();
    const found = findValidToken(db, t2, "email_verify");
    expect(found).not.toBeNull();
    expect(found?.userId).toBe("usr_1");

    found!.usedAt = new Date().toISOString();
    expect(findValidToken(db, t2, "email_verify")).toBeNull();
  });

  it("renders both a clickable button and a fallback URL link in verification emails", () => {
    const db = {
      ...makeDb(),
      emailTemplates: DEFAULT_EMAIL_TEMPLATES.map((t) => ({ ...t, updatedAt: "" })),
      settings: DEFAULT_SETTINGS,
    };
    const link = "http://localhost:3000/verify-email?token=tok_test_123";
    const { html, text } = renderEmail(db, "email_verification", { name: "Tanmay", link });
    expect(html).toContain(`href="${link}"`);
    expect(html).toContain(`>${link}</a>`);
    expect(text).toContain(link);
  });
});
