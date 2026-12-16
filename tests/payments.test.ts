import crypto from "node:crypto";
import { describe, expect, it } from "vitest";
import { KEY_PATTERNS, minorUnits, validHmac } from "@/lib/services/payments";
import { addPeriod, unusedValue } from "@/lib/services/razorpay";
import { formatCharge } from "@/lib/utils";

describe("amounts", () => {
  it("converts dollars to the currency that is charged", () => {
    expect(minorUnits(29, "USD", null)).toBe(2900);
    expect(minorUnits(0.29, "USD", null)).toBe(29);
    expect(minorUnits(29, "INR", 85.5)).toBe(247950);
    expect(() => minorUnits(29, "INR", null)).toThrow();
  });
  it("shows the amount that is charged", () => {
    expect(formatCharge(29, { currency: "INR", inrPerUsd: 85.5 })).toBe("₹2,479.50");
    expect(formatCharge(2000, { currency: "INR", inrPerUsd: 100 })).toBe("₹2,00,000");
  });
});

describe("signatures", () => {
  const sign = (payload: string, secret: string) => crypto.createHmac("sha256", secret).update(payload).digest("hex");
  it("accepts only the right signature", () => {
    expect(validHmac("order_1|pay_1", sign("order_1|pay_1", "secret"), "secret")).toBe(true);
    expect(validHmac("order_1|pay_2", sign("order_1|pay_1", "secret"), "secret")).toBe(false);
    expect(validHmac("order_1|pay_1", sign("order_1|pay_1", "other"), "secret")).toBe(false);
    expect(validHmac("order_1|pay_1", "", "secret")).toBe(false);
    expect(validHmac("order_1|pay_1", "not hex", "secret")).toBe(false);
  });
});

describe("keys", () => {
  it("tells secret keys from publishable ones", () => {
    expect(KEY_PATTERNS.stripe.test("sk_test_1234567890")).toBe(true);
    expect(KEY_PATTERNS.stripe.test("pk_test_1234567890")).toBe(false);
    expect(KEY_PATTERNS.razorpayId.test("rzp_live_1234567890")).toBe(true);
    expect(KEY_PATTERNS.razorpayId.test("1234567890")).toBe(false);
  });
});

describe("prepaid periods", () => {
  it("ends on the same day, or the last day of a shorter month", () => {
    expect(addPeriod(new Date("2026-01-15T10:00:00Z"), "monthly").toISOString()).toBe("2026-02-15T10:00:00.000Z");
    expect(addPeriod(new Date("2026-01-31T10:00:00Z"), "monthly").toISOString()).toBe("2026-02-28T10:00:00.000Z");
    expect(addPeriod(new Date("2028-02-29T00:00:00Z"), "yearly").toISOString()).toBe("2029-02-28T00:00:00.000Z");
  });
  it("credits the part that is still ahead", () => {
    const a = { periodStart: "2026-01-01T00:00:00Z", currentPeriodEnd: "2026-01-31T00:00:00Z", periodValue: 30 };
    expect(unusedValue(a, new Date("2026-01-16T00:00:00Z"))).toBe(15);
    expect(unusedValue(a, new Date("2026-03-01T00:00:00Z"))).toBe(0);
    expect(unusedValue(a, new Date("2025-12-01T00:00:00Z"))).toBe(30);
    expect(unusedValue({ ...a, periodValue: null }, new Date("2026-01-16T00:00:00Z"))).toBe(0);
  });
});
