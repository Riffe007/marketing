import { formatValue, PIPELINE_STAGES } from "@/components/charts/format";
import { TARGET_LABELS, type CampaignSummary } from "@/lib/monitoring";

const day = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
const dayYear = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });

/** "Nov 3 – Nov 30, 2026", or "No dates yet". Dates are calendar days, so read them as UTC. */
export function dateRange(start: string | null, end: string | null) {
  if (!start) return end ? `Until ${dayYear.format(new Date(end))}` : "No dates yet";
  if (!end) return `From ${dayYear.format(new Date(start))}`;
  return `${day.format(new Date(start))} – ${dayYear.format(new Date(end))}`;
}

/** The content pipeline as SegmentedBar segments, in stage order. */
export const pipelineSegments = (pipeline: CampaignSummary["pipeline"]) =>
  PIPELINE_STAGES.map((stage) => ({ label: stage.label, value: pipeline[stage.key], color: stage.color }));

export const pieceCount = (pipeline: CampaignSummary["pipeline"]) =>
  pipeline.draft + pipeline.in_review + pipeline.approved + pipeline.posted;

/** "1,204 / 2,000 sign-ups". */
export function targetText(target: NonNullable<CampaignSummary["target"]>) {
  return `${formatValue(target.actual, "int", false)} / ${formatValue(target.value, "int", false)} ${TARGET_LABELS[target.metric].toLowerCase()}`;
}

/** Where the time went: "40% of the time gone", "Not started", "Ended". */
export function timeText(elapsed: number | null) {
  if (elapsed === null) return "No dates";
  if (elapsed <= 0) return "Not started";
  if (elapsed >= 1) return "Ended";
  return `${Math.round(elapsed * 100)}% of the time gone`;
}
