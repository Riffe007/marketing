import Link from "next/link";
import { PageHeader } from "@/components/charts/figures";
import { requireProfile } from "@/lib/auth";
import { can } from "@/lib/policy";
import { EMPTY, type Metrics } from "@/lib/reports";
import { MAX_ROWS, isUuid } from "@/lib/results-import";
import { ResultsGrid, type GridPiece } from "./results-grid";
import { ResultsImport } from "./results-import";

const DAY = 24 * 60 * 60 * 1000;
/** Server components render once per request, so reading the clock here is stable for the page. */
const requestTime = () => Date.now();
/** How far back the "show all" view goes; older pieces rarely get new numbers. */
const RECENT_DAYS = 90;

export default async function BulkResultsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { supabase, profile } = await requireProfile();
  const params = await searchParams;
  const showAll = params.show === "all";
  const campaign = isUuid(params.campaign) ? params.campaign : undefined;
  // The same rule as the results form on each piece: your own pieces, or any piece if you approve.
  const seesAll = can(profile, "content.approve");

  let query = supabase
    .from("content_items")
    .select("id, title, channel, posted_at, campaign_id, campaigns(name), content_metrics(*)")
    .eq("status", "posted")
    .order("posted_at", { ascending: false })
    .order("id")
    .limit(1000);
  if (!seesAll) query = query.eq("user_id", profile.id);
  if (campaign) query = query.eq("campaign_id", campaign);
  if (showAll) query = query.gte("posted_at", new Date(requestTime() - RECENT_DAYS * DAY).toISOString());

  const [{ data, error }, { data: campaigns }] = await Promise.all([
    query,
    supabase.from("campaigns").select("id, name").order("created_at", { ascending: false }),
  ]);

  const all: GridPiece[] = (data ?? []).map((row) => {
    // A one-to-one join comes back as an object, or as a one-item list on older API versions.
    const raw = (Array.isArray(row.content_metrics) ? row.content_metrics[0] : row.content_metrics) as Record<string, unknown> | null;
    return {
      id: row.id,
      title: row.title,
      channel: row.channel,
      posted_at: row.posted_at,
      campaign_name: (row.campaigns as unknown as { name: string } | null)?.name ?? null,
      metrics: raw ? (Object.fromEntries(Object.keys(EMPTY).map((k) => [k, Number(raw[k] ?? 0)])) as Metrics) : null,
    };
  });
  const listed = showAll ? all : all.filter((p) => !p.metrics);
  const pieces = listed.slice(0, MAX_ROWS);

  const link = (next: { show?: string; campaign?: string }) => {
    const out = new URLSearchParams();
    if (next.show) out.set("show", next.show);
    if (next.campaign) out.set("campaign", next.campaign);
    const s = out.toString();
    return `/reports/results${s ? `?${s}` : ""}`;
  };
  const exportHref = `/api/reports/export${campaign ? `?campaign=${campaign}` : ""}`;

  return (
    <div className="min-w-0 space-y-4">
      <PageHeader
        title="Enter results in bulk"
        description={
          <>
            Type in the numbers from each platform for many posted pieces at once, then save them together. Leave a box
            empty if you do not have that number. {seesAll ? "You can record results for any posted piece." : "You can record results for your own pieces."}
          </>
        }
        actions={
          <Link href="/reports" className="btn-secondary">
            Back to Analytics
          </Link>
        }
      />

      <form className="flex flex-wrap items-end gap-2" action="/reports/results">
        <div>
          <label className="eyebrow mb-1 block" htmlFor="show">
            Show
          </label>
          <select id="show" name="show" className="input" defaultValue={showAll ? "all" : ""}>
            <option value="">Pieces with no results yet</option>
            <option value="all">Everything posted in the last {RECENT_DAYS} days</option>
          </select>
        </div>
        <div>
          <label className="eyebrow mb-1 block" htmlFor="campaign">
            Campaign
          </label>
          <select id="campaign" name="campaign" className="input" defaultValue={campaign ?? ""}>
            <option value="">All campaigns</option>
            {(campaigns ?? []).map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </div>
        <button className="btn">Apply</button>
        {(showAll || campaign) && (
          <Link href={link({})} className="btn-ghost">
            Reset
          </Link>
        )}
      </form>

      {error ? (
        <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">
          The pieces could not be loaded. Refresh the page to try again.
        </p>
      ) : (
        <>
          {listed.length > pieces.length && (
            <p className="text-sm text-slate-600">
              Showing the latest {pieces.length} of {listed.length} pieces. Save these, then come back for the rest, or choose a
              campaign to narrow the list.
            </p>
          )}
          <ResultsGrid pieces={pieces} showAll={showAll} />
        </>
      )}

      <ResultsImport exportHref={exportHref} />
    </div>
  );
}
