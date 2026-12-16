import type { Database } from "@/lib/types";

/**
 * Countries offered in dropdowns. The list lives in the `countries` table and is maintained by platform
 * administrators (Admin → Countries); organizations store the ISO 3166-1 alpha-2 code.
 */

export interface CountryOption {
  code: string;
  name: string;
}

/** Active countries, A–Z, plus `keep` (an organization's current country) even when it has since been hidden. */
export function countryOptions(db: Database, keep?: string | null): CountryOption[] {
  return db.countries
    .filter((c) => c.active || (keep && c.code === keep))
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((c) => ({ code: c.code, name: c.name }));
}

export function countryName(db: Database, code: string | null | undefined) {
  if (!code) return "";
  return db.countries.find((c) => c.code === code)?.name ?? code;
}

/**
 * Normalizes a submitted country value to a code. Returns "" for empty input, or null when the value is not a
 * country the user may choose (unknown, or hidden unless it is the organization's current one).
 */
export function resolveCountry(db: Database, value: unknown, current?: string | null): string | null {
  const code = String(value ?? "").trim().toUpperCase();
  if (!code) return "";
  const country = db.countries.find((c) => c.code === code);
  if (!country) return null;
  if (!country.active && code !== current) return null;
  return code;
}

/** Display name for a location code from edge headers ("US" → "United States"; missing/"UNKNOWN" → "Unknown"). */
export function locationName(db: Database, code: string | null | undefined) {
  const c = String(code ?? "").trim().toUpperCase();
  if (!c || c === "UNKNOWN" || c === "XX" || c === "T1") return "Unknown";
  return db.countries.find((x) => x.code === c)?.name ?? c;
}
