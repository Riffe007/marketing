/**
 * How a period and campaign are described in words, so a saved analysis and the screen that
 * shows it name the same scope the same way. Shared by the Insights page and the insights API.
 */

const DAY = 24 * 60 * 60 * 1000;
const calendarDay = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });

export type InsightScope = { from?: string; to?: string; campaign?: string; campaign_name?: string | null };

const parse = (d: string) => Date.parse(`${d}T00:00:00Z`);

/** "Last 30 days" when the period ends today, otherwise its dates; "All time" without any. */
export function periodLabel(from: string | undefined, to: string | undefined, today: string) {
  if (from && (!to || to >= today)) {
    const days = Math.round((parse(today) - parse(from)) / DAY) + 1;
    return `Last ${days} day${days === 1 ? "" : "s"}`;
  }
  if (from && to) return `${calendarDay.format(new Date(parse(from)))} – ${calendarDay.format(new Date(parse(to)))}`;
  if (to) return `Up to ${calendarDay.format(new Date(parse(to)))}`;
  return "All time";
}

/** The title a saved analysis is filed under, e.g. "Last 30 days · All campaigns". */
export function scopeTitle(scope: InsightScope, today: string) {
  const campaign = scope.campaign ? (scope.campaign_name ?? "One campaign") : "All campaigns";
  return `${periodLabel(scope.from, scope.to, today)} · ${campaign}`.slice(0, 200);
}

/** A date as YYYY-MM-DD in UTC, the form report filters use. */
export const dateOnly = (ms: number) => new Date(ms).toISOString().slice(0, 10);
