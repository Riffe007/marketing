/** Number formats shared by charts and tiles. */
export type ValueFormat = "int" | "money" | "pct";

const compactFmt = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 });
const intFmt = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });
const moneyFmt = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
const moneyCents = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** A value as shown in a tile or tooltip: 1,284 · 12.9K · $4.2K · 3.4%. */
export function formatValue(value: number | null | undefined, format: ValueFormat = "int", compact = true): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "–";
  if (format === "pct") return `${value.toFixed(Math.abs(value) < 10 ? 1 : 0)}%`;
  if (format === "money") {
    if (compact && Math.abs(value) >= 10_000) return `$${compactFmt.format(value)}`;
    return Math.abs(value) < 100 ? moneyCents.format(value) : moneyFmt.format(value);
  }
  return compact && Math.abs(value) >= 10_000 ? compactFmt.format(value) : intFmt.format(value);
}

/** Clean axis ticks from zero to just above `max`: 0, 250, 500… */
export function niceTicks(max: number, count = 4): number[] {
  if (max <= 0) return [0, 1];
  const raw = max / count;
  const power = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * power).find((s) => s >= raw) ?? raw;
  const ticks: number[] = [];
  for (let t = 0; t <= max + step * 0.001; t += step) ticks.push(t);
  if (ticks[ticks.length - 1] < max) ticks.push(ticks[ticks.length - 1] + step);
  return ticks;
}

/** CSS colour of chart series slot n (1-6), in fixed order. */
export const seriesColor = (slot: number) => `var(--color-series-${Math.min(6, Math.max(1, slot))})`;

/**
 * The content pipeline's stages, in order. An ordered blue ramp (darker = earlier), not
 * status colours: a draft is not a problem, just earlier. Use with SegmentedBar.
 */
export const PIPELINE_STAGES = [
  { key: "draft", label: "Draft", color: "#1757ac" },
  { key: "in_review", label: "In review", color: "#2370cd" },
  { key: "approved", label: "Approved", color: "#338ced" },
  { key: "posted", label: "Posted", color: "#84b9f3" },
] as const;

/** Each kind of channel keeps its colour on every chart: social first, email second. */
export const GROUP_SLOT = { social: 1, email: 2 } as const;
