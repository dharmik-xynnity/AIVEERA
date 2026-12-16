import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db/postgres", () => ({ sqlQuery: vi.fn() }));
vi.mock("@/lib/services/scheduler", () => ({ JOBS: [], schedulerEnabled: () => true }));

import { emailState, historyDays, worst } from "@/lib/services/system-status";

describe("system status", () => {
  it("reports the worst component state", () => {
    expect(worst(["operational", "operational"])).toBe("operational");
    expect(worst(["operational", "degraded"])).toBe("degraded");
    expect(worst(["degraded", "outage", "operational"])).toBe("outage");
  });

  it("tolerates a few failed emails but not a share of them", () => {
    expect(emailState(0, 0)).toBe("operational");
    expect(emailState(1000, 2)).toBe("operational");
    expect(emailState(1000, 10)).toBe("operational");
    expect(emailState(40, 3)).toBe("degraded");
    expect(emailState(10, 5)).toBe("outage");
  });

  it("lists the last 30 UTC days, oldest first", () => {
    const days = historyDays(new Date("2026-03-01T23:30:00Z"));
    expect(days).toHaveLength(30);
    expect(days.at(-1)).toBe("2026-03-01");
    expect(days[0]).toBe("2026-01-31");
  });
});
