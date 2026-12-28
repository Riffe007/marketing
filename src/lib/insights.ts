/**
 * Findings worked out from the results by plain rules, without the AI: what is working,
 * what is falling behind, and what the numbers cannot tell yet. Shown on the command center
 * and the Insights screen. Pure, so each rule is tested on its own.
 */
import { channelLabel } from "@/lib/channels";
import type { CampaignSummary } from "@/lib/monitoring";
import { RATE_LABELS, byGroup, groupOf, rates, reach, total, type ChannelGroup, type Piece, type RateKey } from "@/lib/reports";

export type Finding = {
  id: string;
  kind: "win" | "risk" | "gap" | "info";
  title: string;
  detail: string;
  href?: string;
};

export type InsightInput = {
  /** Posted pieces in the period being looked at. */
  current: Piece[];
  /** Posted pieces in the period just before it, the same length. */
  previous: Piece[];
  benchmarks: { channel_group: string; metric: string; value: number }[];
  campaigns: CampaignSummary[];
  /** Days in the period. */
  days: number;
  now: number;
  /** Hours from submission to approval, for pieces approved in the period. */
  approvalHours?: number[];
  /** Campaign totals from Salesforce, for people who may see them. */
  salesforce?: { name: string; sent: number; responses: number; won: number; amount_won: number }[];
};

const DAY = 24 * 60 * 60 * 1000;
const GROUP_LABEL: Record<ChannelGroup, string> = { email: "Email", social: "Social" };
const pct = (n: number) => `${n.toFixed(n < 10 ? 1 : 0)}%`;
const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;

/** At least this many measured pieces before a rate is compared with anything. */
const MIN_MEASURED = 3;

/** The main rate for each kind of channel, and whether lower is better. */
const LEAD_RATE: Record<ChannelGroup, RateKey> = { email: "click_rate", social: "engagement_rate" };

export function findInsights(input: InsightInput): Finding[] {
  const out: Finding[] = [];
  const { current, previous, benchmarks, campaigns, days, now } = input;
  const cur = total(current);
  const prev = total(previous);
  const measured = current.filter((p) => p.metrics);

  // Nothing to say without results; say that instead.
  if (!current.length) {
    out.push({
      id: "nothing-posted",
      kind: "gap",
      title: `Nothing was posted in the last ${days} days`,
      detail: "Results and trends appear here once approved pieces go out and their results are recorded.",
      href: "/calendar",
    });
  }

  // Sign-ups and reach compared with the period before.
  for (const [key, label, value, before] of [
    ["signups", "Sign-ups", cur.conversions, prev.conversions],
    ["reach", "People reached", reach(cur), reach(prev)],
  ] as const) {
    if (before >= 10 && value > 0) {
      const change = ((value - before) / before) * 100;
      if (change >= 20) {
        out.push({
          id: `${key}-up`,
          kind: "win",
          title: `${label} up ${Math.round(change)}%`,
          detail: `${value.toLocaleString("en-US")} in the last ${days} days, against ${before.toLocaleString("en-US")} in the ${days} days before.`,
        });
      } else if (change <= -20) {
        out.push({
          id: `${key}-down`,
          kind: "risk",
          title: `${label} down ${Math.round(-change)}%`,
          detail: `${value.toLocaleString("en-US")} in the last ${days} days, against ${before.toLocaleString("en-US")} in the ${days} days before. Check what changed in channels, timing or offer.`,
        });
      }
    }
  }

  // Each kind of channel against its benchmark, on its main rate and the unsubscribe rate.
  for (const g of byGroup(current)) {
    if (g.measured < MIN_MEASURED) continue;
    const checks: { key: RateKey; lowerIsBetter: boolean }[] = [
      { key: LEAD_RATE[g.group], lowerIsBetter: false },
      { key: "conversion_rate", lowerIsBetter: false },
      ...(g.group === "email" ? [{ key: "unsubscribe_rate" as RateKey, lowerIsBetter: true }] : []),
    ];
    for (const { key, lowerIsBetter } of checks) {
      const ours = g.rates[key];
      const bench = benchmarks.find((b) => b.channel_group === g.group && b.metric === key)?.value;
      if (ours === null || ours === undefined || bench === undefined || bench <= 0) continue;
      const ratio = ours / bench;
      const better = lowerIsBetter ? ratio <= 0.8 : ratio >= 1.2;
      const worse = lowerIsBetter ? ratio >= 1.25 : ratio <= 0.8;
      if (!better && !worse) continue;
      out.push({
        id: `bench-${g.group}-${key}`,
        kind: better ? "win" : "risk",
        title: `${GROUP_LABEL[g.group]} ${RATE_LABELS[key].toLowerCase()} ${better ? "beats" : "trails"} the benchmark`,
        detail: `${pct(ours)} across ${plural(g.measured, "measured piece")}, against a benchmark of ${pct(bench)}.`,
        href: "/reports",
      });
    }
  }

  // The channel that drew the most response for its reach.
  const byChannel = new Map<string, Piece[]>();
  for (const p of measured) byChannel.set(p.channel, [...(byChannel.get(p.channel) ?? []), p]);
  const ranked = [...byChannel.entries()]
    .filter(([, list]) => list.length >= MIN_MEASURED)
    .map(([channel, list]) => {
      const sum = total(list);
      const rate = rates(groupOf(channel), sum)[LEAD_RATE[groupOf(channel)]] ?? null;
      return { channel, count: list.length, rate };
    })
    .filter((c) => c.rate !== null)
    .sort((a, b) => (b.rate ?? 0) - (a.rate ?? 0));
  if (ranked.length >= 2) {
    const best = ranked[0];
    out.push({
      id: "best-channel",
      kind: "win",
      title: `${channelName(best.channel)} is your strongest channel`,
      detail: `${pct(best.rate!)} ${RATE_LABELS[LEAD_RATE[groupOf(best.channel)]].toLowerCase()} over ${plural(best.count, "piece")}, ahead of ${channelName(ranked[1].channel)} at ${pct(ranked[1].rate!)}.`,
      href: "/reports",
    });
  }

  // The single piece that drove the most sign-ups, when it stands out.
  const top = measured
    .filter((p) => (p.metrics?.conversions ?? 0) > 0)
    .sort((a, b) => b.metrics!.conversions - a.metrics!.conversions)[0];
  if (top && cur.conversions >= 5 && top.metrics!.conversions / cur.conversions >= 0.25) {
    out.push({
      id: "top-piece",
      kind: "win",
      title: `One piece drove ${Math.round((top.metrics!.conversions / cur.conversions) * 100)}% of sign-ups`,
      detail: `“${top.title}” (${channelName(top.channel)}) brought ${plural(top.metrics!.conversions, "sign-up")}. Consider reusing its angle and call to action.`,
      href: `/library/${top.id}`,
    });
  }

  // Money spent with nothing to show for it.
  const spentNoResult = measured.filter((p) => p.metrics!.spend > 0 && p.metrics!.conversions === 0 && p.metrics!.clicks === 0);
  if (spentNoResult.length) {
    const spend = spentNoResult.reduce((s, p) => s + p.metrics!.spend, 0);
    out.push({
      id: "spend-no-result",
      kind: "risk",
      title: `$${spend.toFixed(0)} spent with no clicks or sign-ups`,
      detail: `${plural(spentNoResult.length, "paid piece")} recorded spend but no response. Review targeting or pause them.`,
      href: "/reports",
    });
  }

  // What Salesforce says campaigns brought in.
  const crm = input.salesforce ?? [];
  const raised = [...crm].sort((a, b) => b.amount_won - a.amount_won)[0];
  if (raised && raised.amount_won > 0) {
    out.push({
      id: "salesforce-raised",
      kind: "win",
      title: `${raised.name} has brought in the most`,
      detail: `$${Math.round(raised.amount_won).toLocaleString("en-US")} from ${plural(raised.won, "won opportunity", "won opportunities")} in Salesforce since it began.`,
    });
  }
  const silent = crm.filter((c) => c.sent >= 100 && c.responses === 0);
  if (silent.length) {
    out.push({
      id: "salesforce-no-response",
      kind: "gap",
      title: `${plural(silent.length, "Salesforce campaign")} with no responses`,
      detail: `${silent.slice(0, 3).map((c) => c.name).join(", ")} went to 100 or more people with no response recorded. Check that responses are being logged in Salesforce.`,
    });
  }

  // Campaigns that need someone.
  const atRisk = campaigns.filter((c) => c.health === "at_risk");
  for (const c of atRisk.slice(0, 3)) {
    out.push({
      id: `campaign-${c.id}`,
      kind: "risk",
      title: `${c.name} is at risk`,
      detail: c.issues.map((i) => i.text).join("; ") + ".",
      href: `/campaigns/${c.id}`,
    });
  }

  // Blind spots: posted pieces without results.
  const unmeasured = current.filter((p) => !p.metrics && p.posted_at && now - Date.parse(p.posted_at) > 3 * DAY);
  if (unmeasured.length && current.length) {
    const share = Math.round((unmeasured.length / current.length) * 100);
    out.push({
      id: "unmeasured",
      kind: "gap",
      title: `${share}% of posted pieces have no results`,
      detail: `${plural(unmeasured.length, "piece")} went out more than 3 days ago with nothing recorded, so the numbers here undercount. Add results, or connect a tool to send them in.`,
      href: "/reports",
    });
  }

  // Posting has gone quiet.
  const lastPost = Math.max(0, ...current.map((p) => (p.posted_at ? Date.parse(p.posted_at) : 0)));
  if (current.length && now - lastPost > 7 * DAY) {
    out.push({
      id: "quiet",
      kind: "risk",
      title: `Nothing posted in ${Math.floor((now - lastPost) / DAY)} days`,
      detail: "Regular posting keeps SAVI in front of Veterans and supporters. Check the calendar for gaps.",
      href: "/calendar",
    });
  }

  // Approvals are slow.
  const hours = input.approvalHours ?? [];
  if (hours.length >= 3) {
    const sorted = [...hours].sort((a, b) => a - b);
    const median = sorted[Math.floor(sorted.length / 2)];
    if (median > 48) {
      out.push({
        id: "slow-approvals",
        kind: "risk",
        title: `Approval typically takes ${Math.round(median / 24)} days`,
        detail: `Half of the pieces approved in this period waited more than ${Math.round(median)} hours. Time-sensitive posts may miss their moment.`,
        href: "/approvals",
      });
    }
  }

  if (!out.length) {
    out.push({
      id: "steady",
      kind: "info",
      title: "Nothing stands out",
      detail: "Results are in line with the previous period and the benchmarks. Use the AI analysis for a closer look.",
    });
  }

  const order: Record<Finding["kind"], number> = { risk: 0, win: 1, gap: 2, info: 3 };
  return out.sort((a, b) => order[a.kind] - order[b.kind]);
}

const channelName = channelLabel;
