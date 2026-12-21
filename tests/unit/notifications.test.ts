import { describe, expect, it } from "vitest";
import { weeklyDigestDue } from "@/lib/notifications";

// December is Eastern Standard Time (UTC-5): Monday 8:00 ET is 13:00 UTC.
describe("weeklyDigestDue", () => {
  it("is this Monday 8:00 Eastern once that has passed", () => {
    expect(new Date(weeklyDigestDue(Date.parse("2026-12-21T15:30:12Z"))).toISOString()).toBe("2026-12-21T13:00:00.000Z");
  });

  it("is last Monday early on a Monday morning", () => {
    expect(new Date(weeklyDigestDue(Date.parse("2026-12-21T12:59:00Z"))).toISOString()).toBe("2026-12-14T13:00:00.000Z");
  });

  it("is the Monday before for later days in the week", () => {
    expect(new Date(weeklyDigestDue(Date.parse("2026-12-19T03:00:00Z"))).toISOString()).toBe("2026-12-14T13:00:00.000Z");
  });

  it("follows daylight saving time (UTC-4 in summer)", () => {
    expect(new Date(weeklyDigestDue(Date.parse("2026-07-08T10:00:00Z"))).toISOString()).toBe("2026-07-06T12:00:00.000Z");
  });
});
