/**
 * The numbers behind the command center and campaign pages: how each campaign is doing,
 * results over time, and whether the hub's sending is healthy. The pure functions at the top
 * hold the rules (and are unit-tested); the loaders below read the database.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { EMPTY, add, reach, type Metrics, type Piece } from "@/lib/reports";

const DAY = 24 * 60 * 60 * 1000;

// Campaign health ------------------------------------------------------------------------------

export type TargetMetric = "reach" | "engagements" | "clicks" | "conversions";

export const TARGET_LABELS: Record<TargetMetric, string> = {
  reach: "People reached",
  engagements: "Engagements",
  clicks: "Clicks",
  conversions: "Sign-ups",
};

export type PieceState = {
  id: string;
  status: "draft" | "in_review" | "approved" | "posted";
  scheduled_for: string | null;
  submitted_at: string | null;
  posted_at: string | null;
  publish_gave_up_at: string | null;
  metrics: Metrics | null;
};

export type CampaignInput = {
  id: string;
  name: string;
  status: "planning" | "active" | "done";
  start_date: string | null;
  end_date: string | null;
  target_metric: TargetMetric | null;
  target_value: number | null;
  budget: number | null;
  pieces: PieceState[];
};

export type Health = "on_track" | "attention" | "at_risk" | "planning" | "done";
export type IssueKind = "send_failed" | "unapproved_soon" | "no_content" | "overdue" | "slow_review" | "unmeasured" | "behind_target" | "over_budget" | "spending_fast";
/** `kind` is stable for code to act on; `text` is for people and may be reworded. */
export type Issue = { kind: IssueKind; severity: "attention" | "at_risk"; text: string };

export type CampaignSummary = {
  id: string;
  name: string;
  status: CampaignInput["status"];
  start_date: string | null;
  end_date: string | null;
  health: Health;
  issues: Issue[];
  pipeline: { draft: number; in_review: number; approved: number; posted: number };
  results: Metrics;
  measured: number;
  /** Share of the campaign's dates that have passed, 0 to 1; null without dates. */
  elapsed: number | null;
  target: { metric: TargetMetric; value: number; actual: number; share: number } | null;
  budget: number | null;
};

const metricValue = (m: Metrics, metric: TargetMetric) => (metric === "reach" ? reach(m) : m[metric]);
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** Works out a campaign's pipeline, results, progress and health at time `now`. */
export function summarizeCampaign(c: CampaignInput, now: number): CampaignSummary {
  const pipeline = { draft: 0, in_review: 0, approved: 0, posted: 0 };
  let results: Metrics = { ...EMPTY };
  let measured = 0;
  for (const p of c.pieces) {
    pipeline[p.status] += 1;
    if (p.metrics) {
      results = add(results, p.metrics);
      measured += 1;
    }
  }

  const start = c.start_date ? Date.parse(`${c.start_date}T00:00:00Z`) : null;
  const end = c.end_date ? Date.parse(`${c.end_date}T23:59:59Z`) : null;
  const elapsed = start !== null && end !== null && end > start ? Math.min(1, Math.max(0, (now - start) / (end - start))) : null;

  const target =
    c.target_metric && c.target_value
      ? {
          metric: c.target_metric,
          value: c.target_value,
          actual: metricValue(results, c.target_metric),
          share: metricValue(results, c.target_metric) / c.target_value,
        }
      : null;

  const base = { id: c.id, name: c.name, status: c.status, start_date: c.start_date, end_date: c.end_date, pipeline, results, measured, elapsed, target, budget: c.budget };

  if (c.status === "done" || (end !== null && end < now)) return { ...base, health: "done", issues: [] };
  if (!c.pieces.length && (start === null || start > now)) {
    // Still planning, but a week from launch with nothing written is worth a nudge.
    const daysToStart = start === null ? null : Math.ceil((start - now) / DAY);
    if (daysToStart !== null && daysToStart <= 7) {
      const when = daysToStart <= 1 ? "tomorrow" : `in ${daysToStart} days`;
      return { ...base, health: "attention", issues: [{ kind: "no_content", severity: "attention", text: `Starts ${when} and has no content yet` }] };
    }
    return { ...base, health: "planning", issues: [] };
  }

  const issues: Issue[] = [];
  const started = start !== null && start <= now;

  const failed = c.pieces.filter((p) => p.publish_gave_up_at && p.status === "approved").length;
  if (failed) issues.push({ kind: "send_failed", severity: "at_risk", text: `${plural(failed, "piece")} could not be sent` });

  const soonUnapproved = c.pieces.filter(
    (p) =>
      (p.status === "draft" || p.status === "in_review") &&
      p.scheduled_for &&
      Date.parse(p.scheduled_for) - now < 3 * DAY,
  ).length;
  if (soonUnapproved) issues.push({ kind: "unapproved_soon", severity: "at_risk", text: `${plural(soonUnapproved, "piece")} due soon or overdue, not yet approved` });

  if (started && !c.pieces.length) issues.push({ kind: "no_content", severity: "at_risk", text: "Started, but has no content" });

  const overdue = c.pieces.filter(
    (p) => p.status === "approved" && !p.publish_gave_up_at && p.scheduled_for && Date.parse(p.scheduled_for) < now - 60 * 60 * 1000,
  ).length;
  if (overdue) issues.push({ kind: "overdue", severity: "attention", text: `${plural(overdue, "piece")} overdue to send` });

  const slowReview = c.pieces.filter((p) => p.status === "in_review" && p.submitted_at && now - Date.parse(p.submitted_at) > 3 * DAY).length;
  if (slowReview) issues.push({ kind: "slow_review", severity: "attention", text: `${plural(slowReview, "piece")} waiting over 3 days for approval` });

  const unmeasured = c.pieces.filter((p) => p.status === "posted" && !p.metrics && p.posted_at && now - Date.parse(p.posted_at) > 3 * DAY).length;
  if (unmeasured) issues.push({ kind: "unmeasured", severity: "attention", text: `${plural(unmeasured, "posted piece")} with no results recorded` });

  // Behind target: judged once a quarter of the time has passed, against a straight line to the goal.
  if (target && elapsed !== null && elapsed >= 0.25) {
    const pace = target.share / elapsed;
    const words = `${Math.round(target.share * 100)}% of the ${TARGET_LABELS[target.metric].toLowerCase()} target with ${Math.round(elapsed * 100)}% of the time gone`;
    if (pace < 0.5) issues.push({ kind: "behind_target", severity: "at_risk", text: words });
    else if (pace < 0.8) issues.push({ kind: "behind_target", severity: "attention", text: words });
  }

  // Budget: over it is a problem; spending well ahead of the calendar is a warning, judged
  // once half the budget is gone so a single up-front boost does not raise it.
  if (c.budget && c.budget > 0 && results.spend > 0) {
    const used = results.spend / c.budget;
    const money = (n: number) => `$${Math.round(n).toLocaleString("en-US")}`;
    if (used > 1) {
      issues.push({ kind: "over_budget", severity: "at_risk", text: `Spent ${money(results.spend)} of a ${money(c.budget)} budget` });
    } else if (elapsed !== null && used >= 0.5 && used > elapsed + 0.25) {
      issues.push({
        kind: "spending_fast",
        severity: "attention",
        text: `${Math.round(used * 100)}% of the budget spent with ${Math.round(elapsed * 100)}% of the time gone`,
      });
    }
  }

  const health: Health = issues.some((i) => i.severity === "at_risk")
    ? "at_risk"
    : issues.length
      ? "attention"
      : c.status === "planning" && !started
        ? "planning"
        : "on_track";
  return { ...base, health, issues };
}

// Results over time ----------------------------------------------------------------------------

export type Buckets = { labels: string[]; starts: number[] };

const weekLabel = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

/**
 * Periods for a trend chart from `from` to `to`: days for up to 14 days, otherwise weeks.
 * Posting happens a few times a week, so daily points over a month are mostly spikes.
 * Weeks are counted back from `to`, so the newest week is always complete; only the oldest
 * may be cut short by the start of the period. Each bucket is labelled by its first day.
 */
export function buckets(from: number, to: number): Buckets {
  const size = to - from <= 14 * DAY ? DAY : 7 * DAY;
  const firstDay = Math.floor(from / DAY) * DAY;
  const starts: number[] = [];
  for (let t = Math.floor(to / DAY) * DAY - size + DAY; t + size > firstDay; t -= size) starts.unshift(t);
  return { starts, labels: starts.map((t) => weekLabel.format(new Date(Math.max(t, firstDay)))) };
}

/** Sums `value` of each posted piece into the bucket its posting date falls in. */
export function seriesOver(pieces: Piece[], b: Buckets, value: (m: Metrics) => number): number[] {
  const out = b.starts.map(() => 0);
  const size = b.starts.length > 1 ? b.starts[1] - b.starts[0] : DAY;
  for (const p of pieces) {
    if (!p.posted_at || !p.metrics) continue;
    const t = Date.parse(p.posted_at);
    const i = Math.floor((t - b.starts[0]) / size);
    if (i >= 0 && i < out.length) out[i] += value(p.metrics);
  }
  return out;
}

// Loaders ------------------------------------------------------------------------------------

type CampaignRow = Omit<CampaignInput, "pieces"> & {
  content_items: (Omit<PieceState, "metrics"> & { content_metrics: unknown })[];
};

/** A content_metrics join (an object, or a one-item list) as Metrics; null when there are none. */
export const toMetrics = (raw: unknown): Metrics | null => {
  const row = Array.isArray(raw) ? raw[0] : raw;
  if (!row) return null;
  return Object.fromEntries(Object.keys(EMPTY).map((k) => [k, Number((row as Record<string, unknown>)[k] ?? 0)])) as Metrics;
};

/**
 * Campaigns worth watching: running, upcoming, or finished in the last 30 days, with each
 * one's pieces and results. `ownerId` limits it to one person's campaigns.
 */
export async function loadCampaignBoard(supabase: SupabaseClient, now: number, ownerId?: string, campaignId?: string) {
  let query = supabase
    .from("campaigns")
    .select(
      "id, name, status, start_date, end_date, target_metric, target_value, budget, content_items(id, status, scheduled_for, submitted_at, posted_at, publish_gave_up_at, content_metrics(*))",
    )
    .order("start_date", { ascending: true, nullsFirst: false })
    .limit(200);
  if (campaignId) query = query.eq("id", campaignId);
  else query = query.or(`end_date.is.null,end_date.gte.${new Date(now - 30 * DAY).toISOString().slice(0, 10)}`);
  if (ownerId) query = query.eq("owner_id", ownerId);
  const { data, error } = await query;
  if (error) throw new Error(`Could not load campaigns: ${error.message}`);

  const order: Record<Health, number> = { at_risk: 0, attention: 1, on_track: 2, planning: 3, done: 4 };
  return ((data ?? []) as unknown as CampaignRow[])
    .map((row) =>
      summarizeCampaign(
        {
          ...row,
          budget: row.budget === null ? null : Number(row.budget),
          pieces: (row.content_items ?? []).map(({ content_metrics, ...p }) => ({ ...p, metrics: toMetrics(content_metrics) })),
        },
        now,
      ),
    )
    .sort((a, b) => order[a.health] - order[b.health] || (a.start_date ?? "").localeCompare(b.start_date ?? ""));
}

export type Check = { name: string; state: "good" | "warning" | "critical" | "off"; detail: string; href?: string };

/**
 * Whether the hub is doing its job: sending on time, approvals moving, automations working,
 * email connected. For approvers and admins (the tables it reads are theirs).
 */
export async function loadOperations(supabase: SupabaseClient, now: number): Promise<Check[]> {
  const since24h = new Date(now - DAY).toISOString();
  const since7d = new Date(now - 7 * DAY).toISOString();
  const [lastRun, runs24h, waiting, oldest, gaveUp, overdue, connections, failedAutomations] = await Promise.all([
    supabase.from("scheduler_runs").select("at, ok, blocked_reason").order("at", { ascending: false }).limit(1).maybeSingle(),
    supabase.from("scheduler_runs").select("sent, failed").gte("at", since24h).limit(500),
    supabase.from("content_items").select("id", { count: "exact", head: true }).eq("status", "in_review"),
    supabase.from("content_items").select("submitted_at").eq("status", "in_review").order("submitted_at").limit(1).maybeSingle(),
    supabase.from("content_items").select("id", { count: "exact", head: true }).eq("status", "approved").not("publish_gave_up_at", "is", null),
    supabase
      .from("content_items")
      .select("id", { count: "exact", head: true })
      .eq("status", "approved")
      .is("publish_gave_up_at", null)
      .lt("scheduled_for", new Date(now - 60 * 60 * 1000).toISOString()),
    supabase.rpc("connected_integrations"),
    supabase.from("automation_runs").select("id", { count: "exact", head: true }).eq("status", "failed").gte("at", since7d),
  ]);

  const checks: Check[] = [];

  // The timer runs every ten minutes; half an hour without a run means it has stopped.
  const last = lastRun.data;
  const minutesAgo = last ? Math.round((now - Date.parse(last.at)) / 60000) : null;
  checks.push(
    !last
      ? { name: "Scheduler", state: "critical", detail: "Has never run. An admin can turn it on under Settings.", href: "/settings" }
      : minutesAgo! > 30
        ? { name: "Scheduler", state: "critical", detail: `Last ran ${ago(minutesAgo!)}. It should run every 10 minutes; see Settings.`, href: "/settings" }
        : { name: "Scheduler", state: last.ok ? "good" : "warning", detail: `Ran ${ago(minutesAgo!)}${last.ok ? "" : ", with errors"}` },
  );

  const sent = (runs24h.data ?? []).reduce((s, r) => s + (r.sent ?? 0), 0);
  const failedSends = (runs24h.data ?? []).reduce((s, r) => s + (r.failed ?? 0), 0);
  const stuck = gaveUp.count ?? 0;
  const late = overdue.count ?? 0;
  const connected = new Set(((connections.data ?? []) as { id: string }[] | string[]).map((c) => (typeof c === "string" ? c : c.id)));
  checks.push(
    stuck
      ? { name: "Publishing", state: "critical", detail: `${plural(stuck, "piece")} could not be sent after every attempt`, href: "/calendar" }
      : !["webhook", "meta", "linkedin", "x", "mailchimp"].some((id) => connected.has(id))
        ? { name: "Publishing", state: "warning", detail: "No social account or publishing automation connected", href: "/integrations" }
        : late
          ? { name: "Publishing", state: "warning", detail: `${plural(late, "piece")} overdue to send`, href: "/calendar" }
          : { name: "Publishing", state: "good", detail: `${sent} sent in 24 hours${failedSends ? `, ${failedSends} retried` : ""}` },
  );

  const queue = waiting.count ?? 0;
  const oldestDays = oldest.data?.submitted_at ? Math.floor((now - Date.parse(oldest.data.submitted_at)) / DAY) : 0;
  checks.push({
    name: "Approvals",
    state: !queue ? "good" : oldestDays >= 3 ? "warning" : "good",
    detail: queue ? `${queue} waiting, oldest ${oldestDays ? `${oldestDays} days` : "today"}` : "Nothing waiting",
    href: "/approvals",
  });

  const failedRuns = failedAutomations.count ?? 0;
  checks.push({
    name: "Automations",
    state: failedRuns ? "warning" : "good",
    detail: failedRuns ? `${plural(failedRuns, "failed run")} this week` : "No failures this week",
    href: "/automations",
  });

  checks.push(
    connected.has("resend") || connected.has("google")
      ? { name: "Email", state: "good", detail: `${connected.has("resend") ? "Resend" : "Gmail"} connected: invitations and alerts are sent` }
      : { name: "Email", state: "off", detail: "Not connected: no alerts or invitation emails", href: "/integrations" },
  );
  return checks;
}

function ago(minutes: number) {
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `${hours} h ago`;
  return `${Math.round(hours / 24)} days ago`;
}
