import Link from "next/link";
import { notFound } from "next/navigation";
import { AlertOctagon, AlertTriangle, ArrowLeft, Lightbulb, Target } from "lucide-react";
import { BarList, SegmentedBar } from "@/components/charts/bars";
import { HealthPill, Meter, Panel, StatTile } from "@/components/charts/figures";
import { formatValue } from "@/components/charts/format";
import { TrendChart } from "@/components/charts/trend-chart";
import { Notice } from "@/components/notice";
import { PlanButton } from "@/components/plan-button";
import { StatusBadge } from "@/components/status-badge";
import { requireProfile } from "@/lib/auth";
import { channelLabel } from "@/lib/channels";
import { buckets, loadCampaignBoard, seriesOver, TARGET_LABELS, toMetrics, type Issue, type TargetMetric } from "@/lib/monitoring";
import { can } from "@/lib/policy";
import { loadPieces } from "@/lib/report-data";
import { costPerConversion, reach, type Metrics } from "@/lib/reports";
import { submitCampaignDrafts, updateCampaign } from "../../campaign-actions";
import { CampaignFields, type CampaignDraft } from "../campaign-fields";
import { dateRange, pieceCount, pipelineSegments, targetText, timeText } from "../campaign-format";

const when = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
  timeZone: "America/New_York",
});

// Read once per request, outside render, so the page stays a pure function of its inputs.
const requestTime = () => Date.now();

const measureOf = (m: Metrics, metric: TargetMetric) => (metric === "reach" ? reach(m) : m[metric]);

/** Turns a problem the monitor found into the thing to do about it. */
function nextStep(issue: Issue, campaignId: string): { text: string; href?: string; link?: string } {
  switch (issue.kind) {
    case "send_failed":
      return { text: "Open the piece marked “Not sent” below, fix the problem, then reschedule it." };
    case "unapproved_soon":
      return { text: "Ask an approver to review them before they are due.", href: "/approvals", link: "Approvals" };
    case "no_content":
      return { text: "Plan the campaign with AI or write the first piece.", href: `/create?campaign=${campaignId}`, link: "Write a piece" };
    case "overdue":
      return { text: "Check that publishing is connected and the scheduler is running.", href: "/calendar", link: "Calendar" };
    case "slow_review":
      return { text: "Remind an approver; these have been waiting a while.", href: "/approvals", link: "Approvals" };
    case "unmeasured":
      return { text: "Open each posted piece and enter its numbers from the platform." };
    case "behind_target":
      return { text: "Behind pace: add more pieces, try another channel, or consider a boost.", href: `/insights?campaign=${campaignId}`, link: "Get insights" };
    case "over_budget":
      return { text: "Pause paid pieces, or raise the budget below if the extra spend was agreed." };
    case "spending_fast":
      return { text: "Check the daily spend on paid pieces so the budget lasts to the end date." };
  }
}

export default async function CampaignPage({ params, searchParams }: PageProps<"/campaigns/[id]">) {
  const { id } = await params;
  const { ok, error, edit } = await searchParams;
  const { supabase, profile } = await requireProfile();
  const now = requestTime();

  const { data: campaign } = await supabase.from("campaigns").select("*").eq("id", id).maybeSingle();
  if (!campaign) notFound();
  const [{ data: pieces }, { data: sites }, board, posted] = await Promise.all([
    supabase
      .from("content_items")
      .select("id, user_id, channel, title, status, scheduled_for, posted_at, review_note, publish_gave_up_at, publish_result, content_metrics(*)")
      .eq("campaign_id", id)
      .order("scheduled_for", { ascending: true, nullsFirst: false }),
    supabase.from("sites").select("id, name, status").eq("campaign_id", id),
    loadCampaignBoard(supabase, now, undefined, id),
    loadPieces(supabase, { campaign: id }),
  ]);
  const summary = board[0];
  if (!summary) notFound();

  // Adding pieces is open to the owner and to oversight roles; changing or deleting the campaign itself is not.
  const canContribute = campaign.owner_id === profile.id || can(profile, "content.viewAll");
  const canEdit = can(profile, "campaigns.edit", { ownerId: campaign.owner_id });
  const myDrafts = (pieces ?? []).filter((p) => p.user_id === profile.id && p.status === "draft").length;

  const results = summary.results;
  const budget = summary.budget;
  const primary: TargetMetric = summary.target?.metric ?? "reach";

  // Results over time: the campaign's dates, stretched to cover any post made outside them.
  const postTimes = posted.filter((p) => p.posted_at && p.metrics).map((p) => Date.parse(p.posted_at!));
  const startAt = campaign.start_date ? Date.parse(`${campaign.start_date}T00:00:00Z`) : null;
  const endAt = campaign.end_date ? Math.min(now, Date.parse(`${campaign.end_date}T23:59:59Z`)) : null;
  const from = Math.min(startAt ?? Infinity, ...postTimes);
  const to = Math.max(endAt ?? -Infinity, ...postTimes);
  const span = postTimes.length && Number.isFinite(from) && Number.isFinite(to) ? buckets(from, Math.max(from, to)) : null;
  const primarySeries = span ? seriesOver(posted, span, (m) => measureOf(m, primary)) : [];
  const second: TargetMetric = primary === "conversions" ? "clicks" : "conversions";
  const secondSeries = span ? seriesOver(posted, span, (m) => measureOf(m, second)) : [];

  // Which channels carried the main measure.
  const byChannel = new Map<string, { value: number; posts: number }>();
  for (const p of posted) {
    if (!p.metrics) continue;
    const row = byChannel.get(p.channel) ?? { value: 0, posts: 0 };
    row.value += measureOf(p.metrics, primary);
    row.posts += 1;
    byChannel.set(p.channel, row);
  }
  const channelRows = [...byChannel.entries()]
    .map(([channel, r]) => ({ label: channelLabel(channel), value: r.value, note: `${r.posts} post${r.posts === 1 ? "" : "s"}` }))
    .sort((a, b) => b.value - a.value);

  const draft: CampaignDraft = {
    name: campaign.name,
    goal: campaign.goal,
    audience: campaign.audience,
    key_message: campaign.key_message,
    channels: (campaign.channels as string[]) ?? [],
    start_date: campaign.start_date,
    end_date: campaign.end_date,
    target_metric: campaign.target_metric,
    target_value: campaign.target_value,
    budget: campaign.budget,
  };
  const target = summary.target;
  const elapsed = summary.elapsed;
  const pace = target && elapsed ? target.share / elapsed : null;
  const total = pieceCount(summary.pipeline);

  return (
    <div className="space-y-6">
      <Link href="/campaigns" className="inline-flex items-center gap-1 text-sm text-slate-500 hover:text-white">
        <ArrowLeft className="size-4" aria-hidden />
        All campaigns
      </Link>
      <Notice ok={ok} error={error} />

      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="font-display text-xl font-semibold text-white sm:text-2xl">{campaign.name}</h1>
            <HealthPill health={summary.health} title={summary.issues.map((i) => i.text).join("\n") || undefined} />
          </div>
          <p className="mt-1 text-sm text-slate-500">
            <span className="capitalize">{campaign.status}</span> · {dateRange(campaign.start_date, campaign.end_date)}
            {elapsed !== null && ` · ${timeText(elapsed)}`}
            {campaign.automation_id && (
              <>
                {" "}
                · Created by an{" "}
                <Link href="/automations" className="underline">
                  automation
                </Link>
              </>
            )}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Link href={`/insights?campaign=${campaign.id}`} className="btn-secondary">
            <Lightbulb className="size-4" aria-hidden />
            Get insights on this campaign
          </Link>
          {canEdit && (
            <form action={updateCampaign} className="flex flex-wrap gap-2">
              <input type="hidden" name="id" value={campaign.id} />
              {campaign.status !== "active" && (
                <button className="btn-secondary" name="intent" value="active">
                  Mark active
                </button>
              )}
              {campaign.status !== "done" && (
                <button className="btn-secondary" name="intent" value="done">
                  Mark done
                </button>
              )}
              <button className="btn-danger" name="intent" value="delete">
                Delete
              </button>
            </form>
          )}
        </div>
      </div>

      {/* What needs doing */}
      {summary.issues.length > 0 && (
        <Panel title="What needs doing">
          <ul className="space-y-3">
            {summary.issues.map((issue) => {
              const step = nextStep(issue, campaign.id);
              const Icon = issue.severity === "at_risk" ? AlertOctagon : AlertTriangle;
              return (
                <li key={issue.text} className="flex gap-3 text-sm">
                  <Icon
                    className={`mt-0.5 size-4 shrink-0 ${issue.severity === "at_risk" ? "text-red-700" : "text-amber-900"}`}
                    aria-label={issue.severity === "at_risk" ? "At risk" : "Needs attention"}
                  />
                  <div>
                    <p className="font-medium text-white">{issue.text}</p>
                    <p className="text-slate-500">
                      {step.text}
                      {step.href && (
                        <>
                          {" "}
                          <Link href={step.href} className="text-slate-700 underline hover:text-white">
                            {step.link}
                          </Link>
                        </>
                      )}
                    </p>
                  </div>
                </li>
              );
            })}
          </ul>
        </Panel>
      )}

      {/* Key numbers */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
        <StatTile
          label="People reached"
          value={reach(results)}
          trend={span ? seriesOver(posted, span, reach) : undefined}
          note={`From ${summary.measured} measured piece${summary.measured === 1 ? "" : "s"}`}
        />
        <StatTile label="Engagements" value={results.engagements} />
        <StatTile label="Clicks" value={results.clicks} />
        <StatTile label="Sign-ups" value={results.conversions} trend={span ? seriesOver(posted, span, (m) => m.conversions) : undefined} />
        <StatTile
          label="Spend"
          value={results.spend}
          format="money"
          note={budget !== null ? `of ${formatValue(budget, "money", false)} budget` : "No budget set"}
        />
        <StatTile label="Cost per sign-up" value={costPerConversion(results)} format="money" note={results.conversions ? undefined : "No sign-ups yet"} />
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <Panel title="Target">
          {target ? (
            <div className="space-y-3">
              <div className="flex items-end justify-between gap-3">
                <p className="font-display text-2xl font-semibold text-white">{formatValue(target.share * 100, "pct")}</p>
                <p className="text-sm tabular-nums text-slate-600">{targetText(target)}</p>
              </div>
              <Meter value={target.actual} target={target.value} label={`Progress to the ${TARGET_LABELS[target.metric].toLowerCase()} target`} />
              <p className="text-sm text-slate-500">
                {elapsed === null
                  ? "Add start and end dates to see whether the campaign is on pace."
                  : elapsed <= 0
                    ? "The campaign has not started yet."
                    : `${Math.round(target.share * 100)}% of target with ${Math.round(elapsed * 100)}% of the time gone${
                        pace === null ? "." : pace >= 1 ? ": ahead of pace." : pace >= 0.8 ? ": roughly on pace." : ": behind pace."
                      }`}
              </p>
            </div>
          ) : (
            <div className="flex items-start gap-3 text-sm">
              <Target className="mt-0.5 size-4 shrink-0 text-slate-500" aria-hidden />
              <div>
                <p className="text-white">No target set.</p>
                <p className="text-slate-500">
                  Say what success looks like (people reached, clicks or sign-ups) and the hub will track progress and warn you
                  when the campaign falls behind.
                </p>
                {canEdit && (
                  <Link href="?edit=1#edit" className="btn-secondary mt-3">
                    Set a target
                  </Link>
                )}
              </div>
            </div>
          )}
        </Panel>

        <Panel title="Content pipeline" action={<span className="text-xs text-slate-500">{total} {total === 1 ? "piece" : "pieces"}</span>}>
          {total ? (
            <SegmentedBar segments={pipelineSegments(summary.pipeline)} label="Pieces by stage" />
          ) : (
            <p className="text-sm text-slate-500">No pieces yet. Plan the campaign with AI or write one yourself.</p>
          )}
        </Panel>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <Panel title={`${TARGET_LABELS[primary]} over time`}>
          {span ? (
            <TrendChart title={`${TARGET_LABELS[primary]} over time`} labels={span.labels} series={[{ name: TARGET_LABELS[primary], slot: 1, values: primarySeries }]} />
          ) : (
            <p className="py-8 text-center text-sm text-slate-500">Results appear here once posted pieces have numbers.</p>
          )}
        </Panel>
        <Panel title={`${TARGET_LABELS[second]} over time`}>
          {span ? (
            <TrendChart title={`${TARGET_LABELS[second]} over time`} labels={span.labels} series={[{ name: TARGET_LABELS[second], slot: 1, values: secondSeries }]} />
          ) : (
            <p className="py-8 text-center text-sm text-slate-500">Results appear here once posted pieces have numbers.</p>
          )}
        </Panel>
      </div>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <Panel title={`${TARGET_LABELS[primary]} by channel`}>
          <BarList title={`${TARGET_LABELS[primary]} by channel`} rows={channelRows} />
        </Panel>

        <Panel title="About this campaign">
          <div className="space-y-4">
            {[
              ["Goal", campaign.goal],
              ["Audience", campaign.audience],
              ["Key message", campaign.key_message],
              ["Channels", ((campaign.channels as string[]) ?? []).map(channelLabel).join(", ")],
            ].map(
              ([label, value]) =>
                value && (
                  <div key={label}>
                    <p className="eyebrow">{label}</p>
                    <p className="mt-1 whitespace-pre-wrap text-sm text-slate-700">{value}</p>
                  </div>
                ),
            )}
            {canContribute && (
              <div className="space-y-3 border-t border-line pt-4">
                <PlanButton campaignId={campaign.id} hasPieces={Boolean(pieces?.length)} />
                <div className="flex flex-wrap gap-2">
                  <Link className="btn-secondary" href={`/create?campaign=${campaign.id}`}>
                    Write a piece
                  </Link>
                  <Link className="btn-secondary" href={`/sites?campaign=${campaign.id}`}>
                    Build a page
                  </Link>
                </div>
              </div>
            )}
          </div>
        </Panel>
      </div>

      {/* Pieces */}
      <Panel
        title="Pieces"
        flush
        action={
          myDrafts > 0 && (
            <form action={submitCampaignDrafts}>
              <input type="hidden" name="id" value={campaign.id} />
              <button className="btn">Send my {myDrafts} draft{myDrafts === 1 ? "" : "s"} for approval</button>
            </form>
          )
        }
      >
        {!pieces?.length && !sites?.length ? (
          <p className="px-5 py-10 text-center text-sm text-slate-500">Nothing yet. Let the AI plan the campaign, or write a piece yourself.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="data-table min-w-[48rem]">
              <thead>
                <tr>
                  <th>Title</th>
                  <th>Channel</th>
                  <th>Status</th>
                  <th>When (ET)</th>
                  <th className="num">Reached</th>
                  <th className="num">Clicks</th>
                  <th className="num">Sign-ups</th>
                </tr>
              </thead>
              <tbody>
                {(sites ?? []).map((site) => (
                  <tr key={site.id}>
                    <td>
                      <Link href={`/sites/${site.id}`} className="font-medium text-white hover:underline">
                        {site.name}
                      </Link>
                    </td>
                    <td className="text-slate-600">Web page</td>
                    <td>
                      <StatusBadge status={site.status} />
                    </td>
                    <td className="text-slate-500">–</td>
                    <td className="num text-slate-500">–</td>
                    <td className="num text-slate-500">–</td>
                    <td className="num text-slate-500">–</td>
                  </tr>
                ))}
                {(pieces ?? []).map((piece) => {
                  const m = toMetrics(piece.content_metrics);
                  // Gave up only matters while the piece is still waiting to go out.
                  const failed = piece.publish_gave_up_at && piece.status === "approved";
                  const date = piece.status === "posted" ? (piece.posted_at ?? piece.scheduled_for) : piece.scheduled_for;
                  return (
                    <tr key={piece.id}>
                      <td className="max-w-80">
                        <Link href={`/library/${piece.id}`} className="font-medium text-white hover:underline">
                          {piece.title}
                        </Link>
                        {failed && (
                          <p className="mt-1 flex items-start gap-1 rounded bg-red-50 px-2 py-1 text-xs text-red-700">
                            <AlertOctagon className="mt-px size-3.5 shrink-0" aria-hidden />
                            <span>
                              <strong>Not sent.</strong> {piece.publish_result ?? "Every attempt failed."} Reschedule it to try again.
                            </span>
                          </p>
                        )}
                        {piece.review_note && piece.status === "draft" && (
                          <p className="mt-1 rounded bg-amber-50 px-2 py-1 text-xs text-amber-900">Reviewer: {piece.review_note}</p>
                        )}
                      </td>
                      <td className="whitespace-nowrap text-slate-600">{channelLabel(piece.channel)}</td>
                      <td>
                        <StatusBadge status={piece.status} scheduledFor={piece.scheduled_for} />
                      </td>
                      <td className="whitespace-nowrap text-slate-500">{date ? when.format(new Date(date)) : "Not scheduled"}</td>
                      <td className="num">{m ? formatValue(reach(m)) : "–"}</td>
                      <td className="num">{m ? formatValue(m.clicks) : "–"}</td>
                      <td className="num">{m ? formatValue(m.conversions) : "–"}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      {canEdit && (
        <details className="panel group" open={edit === "1"}>
          <summary className="panel-head cursor-pointer list-none">
            <span className="panel-title">Edit campaign details, target and budget</span>
            <span className="text-xs text-slate-500 group-open:hidden">Show</span>
            <span className="hidden text-xs text-slate-500 group-open:inline">Hide</span>
          </summary>
          {/* The id sits inside the details so browsers open it when following a #edit link. */}
          <form id="edit" action={updateCampaign} className="panel-body max-w-2xl scroll-mt-20 space-y-4">
            <input type="hidden" name="id" value={campaign.id} />
            <input type="hidden" name="intent" value="save" />
            <CampaignFields campaign={draft} idPrefix="edit-" />
            <button className="btn">Save changes</button>
          </form>
        </details>
      )}
    </div>
  );
}
