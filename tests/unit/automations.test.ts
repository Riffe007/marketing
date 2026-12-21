import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/planner", () => ({ planCampaign: vi.fn() }));
vi.mock("@/lib/policy", () => ({ audit: vi.fn() }));

const { occasionsDue } = await import("@/lib/automations");
type Automation = Parameters<typeof occasionsDue>[0];

const weekly = (weekday: number, created_at?: string): Automation => ({
  id: "w",
  name: "Weekly tip",
  enabled: true,
  owner_id: "o",
  trigger_type: "weekly",
  trigger_config: { weekday },
  campaign_template: { name: "Tip for {date}", channels: ["linkedin"] },
  auto_submit: true,
  created_at,
});

describe("weekly and monthly automations", () => {
  // 2026-12-14 is a Monday.
  it("are due on their day, keyed by that day", () => {
    const [occasion] = occasionsDue(weekly(1), "2026-12-14");
    expect(occasion.key).toBe("2026-12-14");
    expect(occasion.start).toBe("2026-12-14");
  });

  it("are made up for a few days when the timer missed the day, under the same key", () => {
    expect(occasionsDue(weekly(1), "2026-12-16")[0]?.key).toBe("2026-12-14");
    expect(occasionsDue(weekly(1), "2026-12-17")[0]?.key).toBe("2026-12-14");
    expect(occasionsDue(weekly(1), "2026-12-18")).toEqual([]);
  });

  it("never make up a day from before the automation existed", () => {
    expect(occasionsDue(weekly(1, "2026-12-15T12:00:00Z"), "2026-12-16")).toEqual([]);
  });

  it("run on the last day of short months", () => {
    const monthly: Automation = { ...weekly(1), trigger_type: "monthly", trigger_config: { day: 31 } };
    expect(occasionsDue(monthly, "2027-02-28")[0]?.key).toBe("2027-02-28");
  });
});

describe("webhook automations", () => {
  it("are never due on a date", () => {
    expect(occasionsDue({ ...weekly(1), trigger_type: "webhook" }, "2026-12-14")).toEqual([]);
  });
});
