/** Turning raw results into the numbers shown in Reports. Pure functions, no database access. */

export type Metrics = {
  delivered: number;
  impressions: number;
  opens: number;
  clicks: number;
  engagements: number;
  conversions: number;
  unsubscribes: number;
  spend: number;
};

export const EMPTY: Metrics = {
  delivered: 0,
  impressions: 0,
  opens: 0,
  clicks: 0,
  engagements: 0,
  conversions: 0,
  unsubscribes: 0,
  spend: 0,
};

export type ChannelGroup = "email" | "social";
export const groupOf = (channel: string): ChannelGroup =>
  channel === "email" || channel === "newsletter" ? "email" : "social";

/** Which numbers are worth asking for, by kind of channel. */
export const FIELDS: Record<ChannelGroup, { key: keyof Metrics; label: string; help?: string }[]> = {
  email: [
    { key: "delivered", label: "Delivered", help: "Emails that reached an inbox" },
    { key: "opens", label: "Opens" },
    { key: "clicks", label: "Clicks" },
    { key: "conversions", label: "Sign-ups or responses", help: "People who did what the email asked" },
    { key: "unsubscribes", label: "Unsubscribes" },
    { key: "spend", label: "Cost ($)" },
  ],
  social: [
    { key: "impressions", label: "Impressions", help: "Times the post was shown" },
    { key: "engagements", label: "Engagements", help: "Likes, comments and shares together" },
    { key: "clicks", label: "Clicks" },
    { key: "conversions", label: "Sign-ups or responses", help: "People who did what the post asked" },
    { key: "spend", label: "Cost ($)", help: "Only if it was boosted or run as an ad" },
  ],
};

export type Piece = {
  id: string;
  title: string;
  channel: string;
  posted_at: string | null;
  campaign_id: string | null;
  campaign_name: string | null;
  author: string | null;
  metrics: Metrics | null;
};

export function add(a: Metrics, b: Metrics): Metrics {
  const out = { ...a };
  for (const key of Object.keys(EMPTY) as (keyof Metrics)[]) out[key] = Number(a[key]) + Number(b[key]);
  return out;
}

export const total = (pieces: Piece[]) =>
  pieces.reduce((sum, p) => (p.metrics ? add(sum, p.metrics) : sum), { ...EMPTY });

/** A percentage, or null when there is nothing to divide by. */
const pct = (part: number, whole: number) => (whole > 0 ? (part / whole) * 100 : null);

export type RateKey = "open_rate" | "click_rate" | "engagement_rate" | "conversion_rate" | "unsubscribe_rate";

export const RATE_LABELS: Record<RateKey, string> = {
  open_rate: "Open rate",
  click_rate: "Click rate",
  engagement_rate: "Engagement rate",
  conversion_rate: "Conversion rate",
  unsubscribe_rate: "Unsubscribe rate",
};

/** How each rate is worked out, shown on the page so the comparison is like for like. */
export const RATE_DEFINITIONS: Record<ChannelGroup, Partial<Record<RateKey, string>>> = {
  email: {
    open_rate: "opens ÷ delivered",
    click_rate: "clicks ÷ delivered",
    conversion_rate: "sign-ups ÷ clicks",
    unsubscribe_rate: "unsubscribes ÷ delivered",
  },
  social: {
    engagement_rate: "engagements ÷ impressions",
    click_rate: "clicks ÷ impressions",
    conversion_rate: "sign-ups ÷ clicks",
  },
};

export function rates(group: ChannelGroup, m: Metrics): Partial<Record<RateKey, number | null>> {
  return group === "email"
    ? {
        open_rate: pct(m.opens, m.delivered),
        click_rate: pct(m.clicks, m.delivered),
        conversion_rate: pct(m.conversions, m.clicks),
        unsubscribe_rate: pct(m.unsubscribes, m.delivered),
      }
    : {
        engagement_rate: pct(m.engagements, m.impressions),
        click_rate: pct(m.clicks, m.impressions),
        conversion_rate: pct(m.conversions, m.clicks),
      };
}

/** People reached: inboxes for email, impressions for social. */
export const reach = (m: Metrics) => m.delivered + m.impressions;
export const costPerConversion = (m: Metrics) => (m.conversions > 0 && m.spend > 0 ? m.spend / m.conversions : null);

export function byGroup(pieces: Piece[]) {
  return (["email", "social"] as ChannelGroup[]).map((group) => {
    const mine = pieces.filter((p) => groupOf(p.channel) === group);
    const sum = total(mine);
    return { group, pieces: mine.length, measured: mine.filter((p) => p.metrics).length, total: sum, rates: rates(group, sum) };
  });
}

export function byCampaign(pieces: Piece[]) {
  const groups = new Map<string, { id: string | null; name: string; pieces: Piece[] }>();
  for (const piece of pieces) {
    const key = piece.campaign_id ?? "none";
    if (!groups.has(key)) groups.set(key, { id: piece.campaign_id, name: piece.campaign_name ?? "Not in a campaign", pieces: [] });
    groups.get(key)!.pieces.push(piece);
  }
  return [...groups.values()]
    .map((g) => {
      const sum = total(g.pieces);
      return {
        id: g.id,
        name: g.name,
        pieces: g.pieces.length,
        total: sum,
        reach: reach(sum),
        clickRate: pct(sum.clicks, reach(sum)),
        conversionRate: pct(sum.conversions, sum.clicks),
        costPerConversion: costPerConversion(sum),
      };
    })
    .sort((a, b) => b.total.conversions - a.total.conversions || b.total.clicks - a.total.clicks);
}

/** The pieces that drew the most response for their reach; needs a minimum reach to count. */
export function topPieces(pieces: Piece[], limit = 5) {
  return pieces
    .filter((p) => p.metrics && reach(p.metrics) >= 20)
    .map((p) => ({ piece: p, clickRate: pct(p.metrics!.clicks, reach(p.metrics!)) ?? 0 }))
    .sort((a, b) => b.piece.metrics!.conversions - a.piece.metrics!.conversions || b.clickRate - a.clickRate)
    .slice(0, limit);
}

export const fmt = {
  int: (n: number) => Math.round(n).toLocaleString("en-US"),
  pct: (n: number | null | undefined) => (n === null || n === undefined ? "–" : `${n.toFixed(n < 10 ? 1 : 0)}%`),
  money: (n: number | null) => (n === null ? "–" : `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`),
};

/** A plain-text digest of results, given to the AI to analyse. */
export function digest(pieces: Piece[], benchmarks: { channel_group: string; metric: string; value: number; source: string | null }[]) {
  const lines: string[] = [];
  const all = total(pieces);
  lines.push(`Posted pieces: ${pieces.length} (${pieces.filter((p) => p.metrics).length} with results recorded).`);
  lines.push(`Totals: reach ${reach(all)}, clicks ${all.clicks}, sign-ups ${all.conversions}, spend $${all.spend.toFixed(2)}.`);
  for (const g of byGroup(pieces)) {
    if (!g.measured) continue;
    lines.push(
      `${g.group === "email" ? "Email" : "Social"}: ${g.measured} pieces; ` +
        Object.entries(g.rates)
          .map(([k, v]) => {
            const b = benchmarks.find((x) => x.channel_group === g.group && x.metric === k);
            return `${RATE_LABELS[k as RateKey]} ${fmt.pct(v)}${b ? ` (benchmark ${fmt.pct(Number(b.value))})` : ""}`;
          })
          .join(", "),
    );
  }
  lines.push("By campaign:");
  for (const c of byCampaign(pieces)) {
    lines.push(`- ${c.name}: ${c.pieces} pieces, reach ${c.reach}, clicks ${c.total.clicks}, sign-ups ${c.total.conversions}, spend $${c.total.spend.toFixed(2)}`);
  }
  lines.push("Individual pieces with results:");
  for (const p of pieces.filter((x) => x.metrics).slice(0, 60)) {
    const m = p.metrics!;
    lines.push(`- [${p.channel}] "${p.title}" (${p.campaign_name ?? "no campaign"}): reach ${reach(m)}, opens ${m.opens}, engagements ${m.engagements}, clicks ${m.clicks}, sign-ups ${m.conversions}`);
  }
  return lines.join("\n");
}
