import { describe, expect, it } from "vitest";
import { countryName, countryOptions, locationName, resolveCountry } from "@/lib/services/countries";
import { makeDb } from "./fixtures";

const db = makeDb({
  countries: [
    { code: "US", name: "United States", active: true, updatedAt: "" },
    { code: "IN", name: "India", active: true, updatedAt: "" },
    { code: "XK", name: "Kosovo", active: false, updatedAt: "" },
  ],
});

describe("countries", () => {
  it("lists active countries A–Z, keeping a hidden current country", () => {
    expect(countryOptions(db).map((c) => c.code)).toEqual(["IN", "US"]);
    expect(countryOptions(db, "XK").map((c) => c.code)).toEqual(["IN", "XK", "US"]);
  });

  it("resolves submitted values to codes", () => {
    expect(resolveCountry(db, "us")).toBe("US");
    expect(resolveCountry(db, "")).toBe("");
    expect(resolveCountry(db, "ZZ")).toBeNull();
    expect(resolveCountry(db, "XK")).toBeNull(); // hidden
    expect(resolveCountry(db, "XK", "XK")).toBe("XK"); // hidden but already the organization's country
  });

  it("names codes, including edge-header location codes", () => {
    expect(countryName(db, "IN")).toBe("India");
    expect(countryName(db, "")).toBe("");
    expect(locationName(db, "us")).toBe("United States");
    expect(locationName(db, "UNKNOWN")).toBe("Unknown");
    expect(locationName(db, null)).toBe("Unknown");
  });
});
