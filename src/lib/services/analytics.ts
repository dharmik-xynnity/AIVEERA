import type { Database } from "@/lib/types";
import { effectiveStatus } from "@/lib/certificate/status";

export function certificateStats(db: Database, orgId: string | null) {
  const certs = db.certificates.filter((c) => !orgId || c.organizationId === orgId);
  const month = new Date().toISOString().slice(0, 7);
  const s = { total: certs.length, issued: 0, active: 0, expired: 0, revoked: 0, replaced: 0, suspended: 0, drafts: 0, thisMonth: 0 };
  for (const c of certs) {
    const st = effectiveStatus(c);
    if (st === "draft" || st === "pending_approval" || st === "pending_signatures" || st === "scheduled") s.drafts++;
    else s.issued++;
    if (st === "valid") s.active++;
    if (st === "expired") s.expired++;
    if (st === "revoked") s.revoked++;
    if (st === "replaced") s.replaced++;
    if (st === "suspended") s.suspended++;
    if (c.issuedTimestamp?.startsWith(month)) s.thisMonth++;
  }
  return s;
}

/** One point per day (UTC) for the last `days` days, from counts by date. */
export function dailySeries(counts: Record<string, number>, days: number) {
  const out: { date: string; label: string; count: number }[] = [];
  const now = new Date();
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date(now.getTime() - i * 86400000).toISOString().slice(0, 10);
    out.push({ date: d, label: d.slice(5), count: counts[d] ?? 0 });
  }
  return out;
}

export function countByMonth(dates: string[]) {
  const counts: Record<string, number> = {};
  for (const d of dates) counts[d.slice(0, 7)] = (counts[d.slice(0, 7)] ?? 0) + 1;
  return counts;
}

/** One point per month (UTC) for the last `months` months, from counts by month. */
export function monthlySeries(counts: Record<string, number>, months: number) {
  const out: { month: string; label: string; count: number }[] = [];
  const now = new Date();
  for (let i = months - 1; i >= 0; i--) {
    const dt = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1));
    const key = dt.toISOString().slice(0, 7);
    out.push({ month: key, label: dt.toLocaleString("en-US", { month: "short", timeZone: "UTC" }), count: counts[key] ?? 0 });
  }
  return out;
}

export function groupCount<T>(items: T[], key: (t: T) => string) {
  const m = new Map<string, number>();
  for (const i of items) m.set(key(i), (m.get(key(i)) ?? 0) + 1);
  return [...m.entries()].map(([name, value]) => ({ name, value })).sort((a, b) => b.value - a.value);
}
