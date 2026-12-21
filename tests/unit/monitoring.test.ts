import { describe, expect, it } from "vitest";
import { buckets, seriesOver, summarizeCampaign, type CampaignInput, type PieceState } from "@/lib/monitoring";
import { EMPTY, type Metrics, type Piece } from "@/lib/reports";

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.parse("2026-12-19T12:00:00Z");
const at = (days: number) => new Date(NOW + days * DAY).toISOString();
const date = (days: number) => at(days).slice(0, 10);

const piece = (over: Partial<PieceState>): PieceState => ({
  id: "p",
  status: "draft",
  scheduled_for: null,
  submitted_at: null,
  posted_at: null,
  publish_gave_up_at: null,
  metrics: null,
  ...over,
});

const campaign = (over: Partial<CampaignInput>): CampaignInput => ({
  id: "c",
  name: "Spring drive",
  status: "active",
  start_date: date(-10),
  end_date: date(20),
  target_metric: null,
  target_value: null,
  budget: null,
  pieces: [],
  ...over,
});

const m = (over: Partial<Metrics>): Metrics => ({ ...EMPTY, ...over });

describe("summarizeCampaign", () => {
  it("is done once the end date has passed", () => {
    expect(summarizeCampaign(campaign({ start_date: date(-30), end_date: date(-2) }), NOW).health).toBe("done");
  });

  it("is planning when it has no pieces and has not started", () => {
    expect(summarizeCampaign(campaign({ status: "planning", start_date: date(15), end_date: date(40) }), NOW).health).toBe("planning");
  });

  it("needs attention when it starts within a week with no content", () => {
    const s = summarizeCampaign(campaign({ status: "planning", start_date: date(4), end_date: date(30) }), NOW);
    expect(s.health).toBe("attention");
    expect(s.issues[0].text).toContain("has no content yet");
  });

  it("is at risk when spend passes the budget", () => {
    const posted = piece({ status: "posted", posted_at: at(-5), metrics: m({ impressions: 1000, clicks: 20, spend: 650 }) });
    const s = summarizeCampaign(campaign({ budget: 600, pieces: [posted] }), NOW);
    expect(s.health).toBe("at_risk");
    expect(s.issues.map((i) => i.kind)).toContain("over_budget");
  });

  it("warns when the budget is going much faster than the calendar", () => {
    // 10 of 30 days gone (a third); 70% of the budget spent.
    const posted = piece({ status: "posted", posted_at: at(-5), metrics: m({ impressions: 1000, clicks: 20, spend: 700 }) });
    const s = summarizeCampaign(campaign({ budget: 1000, pieces: [posted] }), NOW);
    expect(s.issues.map((i) => i.kind)).toContain("spending_fast");
    expect(s.health).toBe("attention");
  });

  it("does not warn about spend under half the budget, however early", () => {
    const posted = piece({ status: "posted", posted_at: at(-5), metrics: m({ impressions: 1000, clicks: 20, spend: 400 }) });
    const s = summarizeCampaign(campaign({ budget: 1000, start_date: date(-1), pieces: [posted] }), NOW);
    expect(s.issues.map((i) => i.kind)).not.toContain("spending_fast");
  });

  it("is at risk when pieces could not be sent", () => {
    const s = summarizeCampaign(campaign({ pieces: [piece({ status: "approved", publish_gave_up_at: at(-1), scheduled_for: at(-1) })] }), NOW);
    expect(s.health).toBe("at_risk");
    expect(s.issues[0].text).toContain("could not be sent");
  });

  it("is at risk when a piece due within 3 days is not approved", () => {
    const s = summarizeCampaign(campaign({ pieces: [piece({ status: "in_review", scheduled_for: at(2), submitted_at: at(-1) })] }), NOW);
    expect(s.health).toBe("at_risk");
    expect(s.issues.map((i) => i.text).join()).toContain("due soon or overdue");
  });

  it("is at risk when under half the pace needed to reach its target, after a quarter of the time", () => {
    // Half the time gone, 10% of the target reached: pace 0.2.
    const s = summarizeCampaign(
      campaign({
        start_date: date(-10),
        end_date: date(9),
        target_metric: "conversions",
        target_value: 100,
        pieces: [piece({ status: "posted", posted_at: at(-1), metrics: m({ conversions: 10 }) })],
      }),
      NOW,
    );
    expect(s.elapsed).toBeGreaterThan(0.25);
    expect(s.health).toBe("at_risk");
    expect(s.target).toMatchObject({ actual: 10, value: 100 });
  });

  it("does not judge pace before a quarter of the time has passed", () => {
    const s = summarizeCampaign(
      campaign({
        start_date: date(-1),
        end_date: date(30),
        target_metric: "conversions",
        target_value: 100,
        pieces: [piece({ status: "posted", posted_at: at(-1), metrics: m({ conversions: 0 }) })],
      }),
      NOW,
    );
    expect(s.health).toBe("on_track");
  });

  it("needs attention for approved pieces overdue to send", () => {
    const s = summarizeCampaign(campaign({ pieces: [piece({ status: "approved", scheduled_for: at(-0.5) })] }), NOW);
    expect(s.health).toBe("attention");
    expect(s.issues[0].text).toContain("overdue");
  });

  it("needs attention for pieces waiting over 3 days for approval", () => {
    const s = summarizeCampaign(campaign({ pieces: [piece({ status: "in_review", submitted_at: at(-4), scheduled_for: at(10) })] }), NOW);
    expect(s.health).toBe("attention");
    expect(s.issues[0].text).toContain("waiting over 3 days");
  });

  it("needs attention for posted pieces with no results", () => {
    const s = summarizeCampaign(campaign({ pieces: [piece({ status: "posted", posted_at: at(-5) })] }), NOW);
    expect(s.health).toBe("attention");
    expect(s.issues[0].text).toContain("no results");
  });

  it("is on track otherwise, and counts the pipeline and sums results", () => {
    const s = summarizeCampaign(
      campaign({
        pieces: [
          piece({ id: "a", status: "draft", scheduled_for: at(10) }),
          piece({ id: "b", status: "in_review", submitted_at: at(-1), scheduled_for: at(10) }),
          piece({ id: "c", status: "approved", scheduled_for: at(5) }),
          piece({ id: "d", status: "posted", posted_at: at(-2), metrics: m({ clicks: 4, conversions: 1, impressions: 100 }) }),
          piece({ id: "e", status: "posted", posted_at: at(-1), metrics: m({ clicks: 6, conversions: 2, delivered: 50 }) }),
        ],
      }),
      NOW,
    );
    expect(s.health).toBe("on_track");
    expect(s.issues).toEqual([]);
    expect(s.pipeline).toEqual({ draft: 1, in_review: 1, approved: 1, posted: 2 });
    expect(s.measured).toBe(2);
    expect(s.results).toMatchObject({ clicks: 10, conversions: 3, impressions: 100, delivered: 50 });
  });
});

describe("buckets and seriesOver", () => {
  const from = Date.parse("2026-12-01T00:00:00Z");

  it("uses days for up to 14 days", () => {
    const b = buckets(from, from + 13 * DAY);
    expect(b.starts).toHaveLength(14);
    expect(b.starts[1] - b.starts[0]).toBe(DAY);
    expect(b.labels[0]).toBe("Dec 1");
  });

  it("uses weeks beyond 14 days, ending with a full week", () => {
    const to = from + 89 * DAY;
    const b = buckets(from, to);
    expect(b.starts[1] - b.starts[0]).toBe(7 * DAY);
    expect(b.starts).toHaveLength(13);
    expect(b.starts[12] + 7 * DAY).toBe(to + DAY);
    // The oldest week starts before the period; it is labelled by the period's first day.
    expect(b.labels[0]).toBe("Dec 1");
  });

  it("sums each posted piece into the bucket of its posting date", () => {
    const b = buckets(from, from + 6 * DAY);
    const p = (posted: string | null, metrics: Metrics | null): Piece => ({
      id: "x",
      title: "x",
      channel: "linkedin",
      posted_at: posted,
      campaign_id: null,
      campaign_name: null,
      author: null,
      metrics,
    });
    const out = seriesOver(
      [
        p("2026-12-01T09:00:00Z", m({ clicks: 2 })),
        p("2026-12-01T20:00:00Z", m({ clicks: 3 })),
        p("2026-12-03T10:00:00Z", m({ clicks: 7 })),
        p("2026-12-03T10:00:00Z", null),
        p("2026-11-30T10:00:00Z", m({ clicks: 100 })),
        p(null, m({ clicks: 100 })),
      ],
      b,
      (x) => x.clicks,
    );
    expect(out).toEqual([5, 0, 7, 0, 0, 0, 0]);
  });
});
