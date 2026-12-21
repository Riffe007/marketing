import { describe, expect, it } from "vitest";
import { findInsights, type InsightInput } from "@/lib/insights";
import type { CampaignSummary } from "@/lib/monitoring";
import { EMPTY, type Metrics, type Piece } from "@/lib/reports";

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.parse("2026-12-19T12:00:00Z");
const ago = (days: number) => new Date(NOW - days * DAY).toISOString();

let n = 0;
const piece = (channel: string, metrics: Partial<Metrics> | null, postedDaysAgo = 1): Piece => ({
  id: `p${++n}`,
  title: `Piece ${n}`,
  channel,
  posted_at: ago(postedDaysAgo),
  campaign_id: null,
  campaign_name: null,
  author: null,
  metrics: metrics ? { ...EMPTY, ...metrics } : null,
});

const input = (over: Partial<InsightInput>): InsightInput => ({
  current: [],
  previous: [],
  benchmarks: [],
  campaigns: [],
  days: 30,
  now: NOW,
  ...over,
});
const ids = (i: InsightInput) => findInsights(i).map((f) => f.id);
const find = (i: InsightInput, id: string) => findInsights(i).find((f) => f.id === id);

describe("findInsights", () => {
  it("says so when nothing was posted", () => {
    const f = find(input({}), "nothing-posted");
    expect(f?.kind).toBe("gap");
    expect(f?.title).toContain("30 days");
  });

  it("calls sign-ups up by at least 20% a win, and down a risk", () => {
    const before = [piece("linkedin", { conversions: 10 }, 40)];
    expect(find(input({ current: [piece("linkedin", { conversions: 12 })], previous: before }), "signups-up")?.kind).toBe("win");
    expect(find(input({ current: [piece("linkedin", { conversions: 11 })], previous: before }), "signups-up")).toBeUndefined();
    expect(find(input({ current: [piece("linkedin", { conversions: 5 })], previous: before }), "signups-down")?.kind).toBe("risk");
  });

  it("flags an email click rate well below the benchmark once 3 pieces are measured", () => {
    const emails = [1, 2, 3].map(() => piece("email", { delivered: 1000, clicks: 10 }));
    const benchmarks = [{ channel_group: "email", metric: "click_rate", value: 2.5 }];
    const f = find(input({ current: emails, benchmarks }), "bench-email-click_rate");
    expect(f?.kind).toBe("risk");
    expect(f?.title).toMatch(/trails/);
  });

  it("makes no benchmark comparison with fewer than 3 measured pieces", () => {
    const emails = [piece("email", { delivered: 1000, clicks: 10 }), piece("email", { delivered: 1000, clicks: 10 }), piece("email", null)];
    const benchmarks = [{ channel_group: "email", metric: "click_rate", value: 2.5 }];
    expect(ids(input({ current: emails, benchmarks })).some((id) => id.startsWith("bench-"))).toBe(false);
  });

  it("flags money spent with no clicks or sign-ups", () => {
    const f = find(input({ current: [piece("facebook", { impressions: 500, spend: 40 })] }), "spend-no-result");
    expect(f?.kind).toBe("risk");
    expect(f?.title).toContain("$40");
  });

  it("calls out posted pieces without results as a blind spot", () => {
    const f = find(input({ current: [piece("linkedin", null, 4), piece("linkedin", { impressions: 100 }, 1)] }), "unmeasured");
    expect(f?.kind).toBe("gap");
    expect(f?.title).toContain("50%");
  });

  it("flags slow approvals when the median wait is over 48 hours", () => {
    const current = [piece("linkedin", { impressions: 100 })];
    expect(find(input({ current, approvalHours: [10, 60, 72] }), "slow-approvals")?.kind).toBe("risk");
    expect(find(input({ current, approvalHours: [10, 20, 72] }), "slow-approvals")).toBeUndefined();
    expect(find(input({ current, approvalHours: [72, 72] }), "slow-approvals")).toBeUndefined();
  });

  it("flags posting that has gone quiet for over a week", () => {
    const f = find(input({ current: [piece("linkedin", { impressions: 100 }, 9)] }), "quiet");
    expect(f?.kind).toBe("risk");
    expect(f?.title).toContain("9 days");
    expect(find(input({ current: [piece("linkedin", { impressions: 100 }, 6)] }), "quiet")).toBeUndefined();
  });

  it("lists risks first, then wins, then blind spots", () => {
    const atRisk = { id: "c1", name: "Spring drive", health: "at_risk", issues: [{ severity: "at_risk", text: "1 piece could not be sent" }] } as CampaignSummary;
    const findings = findInsights(
      input({
        current: [piece("linkedin", { conversions: 20 }), piece("linkedin", null, 4)],
        previous: [piece("linkedin", { conversions: 10 }, 40)],
        campaigns: [atRisk],
      }),
    );
    const kinds = findings.map((f) => f.kind);
    expect(kinds).toEqual([...kinds].sort((a, b) => ["risk", "win", "gap", "info"].indexOf(a) - ["risk", "win", "gap", "info"].indexOf(b)));
    expect(kinds[0]).toBe("risk");
    expect(kinds).toContain("win");
    expect(kinds).toContain("gap");
  });

  it("says nothing stands out when no rule applies", () => {
    const findings = findInsights(input({ current: [piece("linkedin", { impressions: 100, engagements: 5 })] }));
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({ id: "steady", kind: "info", title: "Nothing stands out" });
  });
});
