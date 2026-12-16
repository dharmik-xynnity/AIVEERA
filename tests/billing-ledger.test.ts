import { describe, expect, it } from "vitest";
import { buildQuote, couponDiscountUsd, financialYear, GSTIN_PATTERN, taxRates } from "@/lib/services/ledger";
import { effectiveRate } from "@/lib/services/payments";
import { yearlySaving } from "@/components/PlanCards";
import { formatMoney } from "@/lib/utils";

const gst = { gstEnabled: true, gstRate: 18, sellerState: "24" };

describe("GST", () => {
  it("splits into CGST and SGST in the seller's state, or when no state is given", () => {
    expect(taxRates(gst, { country: "IN", state: "24" }).map((r) => `${r.name} ${r.percent}`)).toEqual(["CGST 9", "SGST 9"]);
    expect(taxRates(gst, { country: "IN", state: "" }).map((r) => r.name)).toEqual(["CGST", "SGST"]);
    expect(taxRates(gst, null).map((r) => r.name)).toEqual(["CGST", "SGST"]);
  });
  it("charges IGST in another state and nothing abroad or when off", () => {
    expect(taxRates(gst, { country: "IN", state: "27" })).toEqual([{ key: "igst-18", name: "IGST", percent: 18 }]);
    expect(taxRates(gst, { country: "US", state: "" })).toEqual([]);
    expect(taxRates({ ...gst, gstEnabled: false }, { country: "IN", state: "24" })).toEqual([]);
  });
  it("checks GSTINs", () => {
    expect(GSTIN_PATTERN.test("24ABCDE1234F1Z5")).toBe(true);
    expect(GSTIN_PATTERN.test("24ABCDE1234F1X5")).toBe(false);
    expect(GSTIN_PATTERN.test("24abcde1234f1z5")).toBe(false);
  });
});

describe("quotes", () => {
  it("converts first, then discounts, then taxes what is left", () => {
    const q = buildQuote({ usd: 100, discountUsd: 20, currency: "INR", inrPerUsd: 85, rates: taxRates(gst, null), coupon: { id: "cpn_1", code: "SAVE20" } });
    expect(q).toMatchObject({ subtotal: 8500, discount: 1700, credit: 0, tax: 1224, total: 8024, couponCode: "SAVE20" });
    expect(q.taxLines).toEqual([{ name: "CGST 9%", percent: 9, amount: 612 }, { name: "SGST 9%", percent: 9, amount: 612 }]);
  });
  it("deducts unused time and never goes below zero", () => {
    expect(buildQuote({ usd: 50, creditUsd: 20, currency: "USD", inrPerUsd: null, rates: [] })).toMatchObject({ subtotal: 50, credit: 20, total: 30 });
    expect(buildQuote({ usd: 50, discountUsd: 40, creditUsd: 20, currency: "USD", inrPerUsd: null, rates: [] })).toMatchObject({ discount: 40, credit: 10, total: 0 });
  });
  it("works out coupon discounts", () => {
    expect(couponDiscountUsd({ kind: "percent", percentOff: 15, amountOffUsd: null }, 590)).toBe(88.5);
    expect(couponDiscountUsd({ kind: "amount", percentOff: null, amountOffUsd: 50 }, 29)).toBe(29);
  });
});

describe("invoices", () => {
  it("numbers by Indian financial year (April to March, India time)", () => {
    expect(financialYear(new Date("2026-04-01T00:00:00+05:30"))).toBe("2026-27");
    expect(financialYear(new Date("2026-03-31T19:00:00Z"))).toBe("2026-27"); // already 1 April in India
    expect(financialYear(new Date("2026-03-31T18:00:00Z"))).toBe("2025-26");
    expect(financialYear(new Date("2027-03-31T12:00:00Z"))).toBe("2026-27");
    expect(financialYear(new Date("2099-06-01T00:00:00Z"))).toBe("2099-00");
  });
  it("shows amounts in their currency", () => {
    expect(formatMoney(15299.25, "INR")).toBe("₹15,299.25");
    expect(formatMoney(-12, "USD")).toBe("-$12.00");
  });
});

describe("rupee rate", () => {
  const now = new Date("2026-12-03T12:00:00Z");
  it("uses the fetched rate with the margin while it is fresh", () => {
    expect(effectiveRate(80, { rateAuto: true, rateMargin: 2, rateAutoValue: 90, rateAutoAt: "2026-12-03T06:00:00Z" }, now)).toBe(91.8);
  });
  it("falls back to the administrator's rate when off or stale", () => {
    expect(effectiveRate(80, { rateAuto: false, rateMargin: 0, rateAutoValue: 90, rateAutoAt: "2026-12-03T06:00:00Z" }, now)).toBe(80);
    expect(effectiveRate(80, { rateAuto: true, rateMargin: 0, rateAutoValue: 90, rateAutoAt: "2026-11-29T06:00:00Z" }, now)).toBe(80);
  });
});

describe("yearly saving", () => {
  it("is worked out from the real prices", () => {
    expect(yearlySaving([{ priceMonthly: 49, priceYearly: 490 }, { priceMonthly: 199, priceYearly: 2268 }])).toEqual({ max: 17, same: false });
    expect(yearlySaving([{ priceMonthly: 10, priceYearly: 100 }, { priceMonthly: 20, priceYearly: 200 }])).toEqual({ max: 17, same: true });
    expect(yearlySaving([{ priceMonthly: 0, priceYearly: 0 }, { priceMonthly: null, priceYearly: null }])).toEqual({ max: 0, same: false });
  });
});
