import Link from "next/link";
import { Plus } from "lucide-react";
import { SegmentedBar } from "@/components/charts/bars";
import { HealthPill, Meter, PageHeader, Panel, StatTile } from "@/components/charts/figures";
import { formatValue } from "@/components/charts/format";
import { Notice } from "@/components/notice";
import { requireProfile } from "@/lib/auth";
import { loadCampaignBoard } from "@/lib/monitoring";
import { reach } from "@/lib/reports";
import { createCampaign } from "../campaign-actions";
import { CampaignFields } from "./campaign-fields";
import { dateRange, pieceCount, pipelineSegments, targetText, timeText } from "./campaign-format";

// Read once per request, outside render, so the page stays a pure function of its inputs.
const requestTime = () => Date.now();

export default async function CampaignsPage({ searchParams }: PageProps<"/campaigns">) {
  const { supabase } = await requireProfile();
  const { ok, error } = await searchParams;
  const now = requestTime();

  // The board holds running, upcoming and recently finished campaigns. Everything else is
  // listed underneath so no campaign is ever out of reach.
  const [board, { data: everything }] = await Promise.all([
    loadCampaignBoard(supabase, now),
    supabase
      .from("campaigns")
      .select("id, name, status, start_date, end_date, content_items(count)")
      .order("end_date", { ascending: false, nullsFirst: false }),
  ]);
  const onBoard = new Set(board.map((c) => c.id));
  const earlier = (everything ?? []).filter((c) => !onBoard.has(c.id));

  const running = board.filter((c) => c.health !== "done" && c.health !== "planning").length;
  const needsHelp = board.filter((c) => c.health === "at_risk" || c.health === "attention").length;
  const totalReach = board.reduce((sum, c) => sum + reach(c.results), 0);
  const totalSignups = board.reduce((sum, c) => sum + c.results.conversions, 0);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Campaigns"
        description="Every campaign at a glance: how its content is moving, how far through its dates it is, and how close it is to its target."
        actions={
          <a href="#new" className="btn">
            <Plus className="size-4" aria-hidden />
            New campaign
          </a>
        }
      />
      <Notice ok={ok} error={error} />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatTile label="Running now" value={running} note={`${board.length} on the board`} />
        <StatTile label="Need attention" value={needsHelp} note={needsHelp ? "Open them below to see why" : "Nothing needs you"} />
        <StatTile label="People reached" value={totalReach} note="Across the campaigns below" />
        <StatTile label="Sign-ups" value={totalSignups} note="Across the campaigns below" />
      </div>

      <Panel title="Campaign board" flush action={<span className="text-xs text-slate-500">Most urgent first</span>}>
        {board.length ? (
          <div className="overflow-x-auto">
            <table className="data-table min-w-[56rem]">
              <thead>
                <tr>
                  <th>Campaign</th>
                  <th>Health</th>
                  <th className="w-40">Content</th>
                  <th className="w-36">Timeline</th>
                  <th className="w-48">Target</th>
                  <th className="num">Reached</th>
                  <th className="num">Sign-ups</th>
                </tr>
              </thead>
              <tbody>
                {board.map((c) => (
                  <tr key={c.id}>
                    <td className="max-w-64">
                      <Link href={`/campaigns/${c.id}`} className="font-medium text-white hover:underline">
                        {c.name}
                      </Link>
                      <p className="text-xs text-slate-500">{dateRange(c.start_date, c.end_date)}</p>
                    </td>
                    <td>
                      <HealthPill health={c.health} title={c.issues.map((i) => i.text).join("\n") || undefined} />
                      {c.issues[0] && (
                        <p className="mt-1 max-w-52 truncate text-xs text-slate-500" title={c.issues.map((i) => i.text).join("\n")}>
                          {c.issues[0].text}
                          {c.issues.length > 1 && ` (+${c.issues.length - 1} more)`}
                        </p>
                      )}
                    </td>
                    <td>
                      <SegmentedBar segments={pipelineSegments(c.pipeline)} label={`${c.name} content`} compact />
                      <p className="mt-1 text-xs text-slate-500">
                        {pieceCount(c.pipeline)} {pieceCount(c.pipeline) === 1 ? "piece" : "pieces"} · {c.pipeline.posted} posted
                      </p>
                    </td>
                    <td>
                      {c.elapsed !== null && <Meter value={Math.round(c.elapsed * 100)} target={100} label={`${c.name} time gone`} />}
                      <p className="mt-1 text-xs text-slate-500">{timeText(c.elapsed)}</p>
                    </td>
                    <td>
                      {c.target ? (
                        <>
                          <Meter value={c.target.actual} target={c.target.value} label={`${c.name} progress to target`} />
                          <p className="mt-1 text-xs tabular-nums text-slate-600">{targetText(c.target)}</p>
                        </>
                      ) : (
                        <span className="text-xs text-slate-500">No target</span>
                      )}
                    </td>
                    <td className="num text-white">{c.measured ? formatValue(reach(c.results)) : "–"}</td>
                    <td className="num text-white">{c.measured ? formatValue(c.results.conversions) : "–"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="px-5 py-10 text-center text-sm text-slate-500">
            No campaigns running or coming up. Describe one below and the AI can plan and draft it for you.
          </p>
        )}
      </Panel>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,420px)]">
        <Panel title={`Finished earlier${earlier.length ? ` (${earlier.length})` : ""}`} flush className="h-fit">
          {earlier.length ? (
            <div className="overflow-x-auto">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Campaign</th>
                    <th>Dates</th>
                    <th className="num">Pieces</th>
                  </tr>
                </thead>
                <tbody>
                  {earlier.map((c) => (
                    <tr key={c.id}>
                      <td>
                        <Link href={`/campaigns/${c.id}`} className="font-medium text-white hover:underline">
                          {c.name}
                        </Link>
                      </td>
                      <td className="whitespace-nowrap text-slate-500">{dateRange(c.start_date, c.end_date)}</td>
                      <td className="num">{(c.content_items as unknown as { count: number }[])[0]?.count ?? 0}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="px-5 py-8 text-center text-sm text-slate-500">
              Campaigns that ended more than 30 days ago move here, so the board stays about what is happening now.
            </p>
          )}
        </Panel>

        <form id="new" action={createCampaign} className="panel h-fit scroll-mt-20">
          <div className="panel-head">
            <h2 className="panel-title">New campaign</h2>
          </div>
          <div className="panel-body space-y-4">
            <CampaignFields idPrefix="new-" />
            <button className="btn w-full">Create campaign</button>
          </div>
        </form>
      </div>
    </div>
  );
}
