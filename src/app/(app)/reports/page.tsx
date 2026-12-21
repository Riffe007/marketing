import { headers } from "next/headers";
import { GROUP_SLOT } from "@/components/charts/format";
import Link from "next/link";
import { ArrowRight, Lightbulb, Minus, TrendingDown, TrendingUp } from "lucide-react";
import { BarList } from "@/components/charts/bars";
import { DeltaBadge, PageHeader, Panel, StatTile } from "@/components/charts/figures";
import { TrendChart } from "@/components/charts/trend-chart";
import { Notice } from "@/components/notice";
import { DataLink, PrintButton } from "@/components/report-tools";
import { requireProfile } from "@/lib/auth";
import { channelLabel } from "@/lib/channels";
import { buckets, seriesOver, type Buckets } from "@/lib/monitoring";
import { can } from "@/lib/policy";
import { filterParams, loadBenchmarkHistory, loadBenchmarks, loadPieces, readFilter, scopeFilter } from "@/lib/report-data";
import {
  RATE_DEFINITIONS,
  RATE_LABELS,
  byCampaign,
  byGroup,
  costPerConversion,
  fmt,
  groupOf,
  reach,
  topPieces,
  total,
  type Metrics,
  type Piece,
  type RateKey,
} from "@/lib/reports";
import { saveBenchmarks } from "../report-actions";

const DAY = 24 * 60 * 60 * 1000;
/** Server components render once per request, so reading the clock here is stable for the page. */
const requestTime = () => Date.now();
const shortDate = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "America/New_York" });
const GROUP_NAMES = { email: "Email and newsletters", social: "Social posts" };
/** For these, a lower number than the benchmark is the good direction. */
const LOWER_IS_BETTER: RateKey[] = ["unsubscribe_rate"];

const MEASURES = {
  reach: { label: "People reached", value: (m: Metrics) => reach(m) },
  engagements: { label: "Engagements", value: (m: Metrics) => m.engagements },
  clicks: { label: "Clicks", value: (m: Metrics) => m.clicks },
  conversions: { label: "Sign-ups", value: (m: Metrics) => m.conversions },
} as const;
type Measure = keyof typeof MEASURES;

const dateOnly = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const startOf = (date: string) => Date.parse(`${date}T00:00:00Z`);

/** Weekly periods for a sparkline; days when the range is under three weeks. */
function sparkBuckets(from: number, to: number): Buckets {
  const size = to - from < 21 * DAY ? DAY : 7 * DAY;
  const starts: number[] = [];
  for (let t = Math.floor(from / DAY) * DAY; t <= to; t += size) starts.push(t);
  // Keep sparklines readable on long ranges: the latest 26 periods.
  const kept = starts.slice(-26);
  return { starts: kept, labels: kept.map((t) => dateOnly(t)) };
}

/** Posted pieces per period, whether or not results are in yet. */
function countOver(pieces: Piece[], b: Buckets): number[] {
  const out = b.starts.map(() => 0);
  const size = b.starts.length > 1 ? b.starts[1] - b.starts[0] : DAY;
  for (const p of pieces) {
    if (!p.posted_at) continue;
    const i = Math.floor((Date.parse(p.posted_at) - b.starts[0]) / size);
    if (i >= 0 && i < out.length) out[i] += 1;
  }
  return out;
}

export default async function ReportsPage({ searchParams }: PageProps<"/reports">) {
  const { supabase, profile } = await requireProfile();
  const params = await searchParams;
  // Only people who see the whole team's work can pick another person.
  const filter = scopeFilter(readFilter(params), profile);
  const seesTeam = can(profile, "content.viewAll");
  const measure: Measure = typeof params.measure === "string" && params.measure in MEASURES ? (params.measure as Measure) : "reach";
  const isAdmin = can(profile, "models.manage");
  const now = requestTime();

  // The previous period of the same length, for "vs previous" changes. Needs a start date.
  const periodEnd = filter.to ? startOf(filter.to) : startOf(dateOnly(now));
  const periodDays = filter.from ? Math.max(1, Math.round((periodEnd - startOf(filter.from)) / DAY) + 1) : null;
  const previous =
    filter.from && periodDays
      ? { ...filter, from: dateOnly(startOf(filter.from) - periodDays * DAY), to: dateOnly(startOf(filter.from) - DAY) }
      : null;

  const canEditBenchmarks = can(profile, "benchmarks.edit");
  const [pieces, previousPieces, benchmarks, history, { data: campaigns }, { data: sites }, { data: people }] = await Promise.all([
    loadPieces(supabase, filter),
    previous ? loadPieces(supabase, previous) : Promise.resolve(null),
    loadBenchmarks(supabase),
    loadBenchmarkHistory(supabase),
    supabase.from("campaigns").select("id, name").order("created_at", { ascending: false }),
    supabase.from("sites").select("name, slug, views").not("published_html", "is", null).order("views", { ascending: false }),
    seesTeam
      ? supabase.from("profiles").select("id, full_name, email").eq("active", true).order("full_name")
      : Promise.resolve({ data: null }),
  ]);
  const personName = (id: string | undefined) => {
    const person = id ? people?.find((p) => p.id === id) : undefined;
    return person ? person.full_name || person.email : null;
  };

  const all = total(pieces);
  const prev = previousPieces ? total(previousPieces) : null;
  const measured = pieces.filter((p) => p.metrics).length;
  const unmeasured = pieces.filter((p) => !p.metrics).slice(0, 8);
  const groups = byGroup(pieces);
  const campaignRows = byCampaign(pieces);
  const best = topPieces(pieces);
  const pageViews = (sites ?? []).reduce((sum, s) => sum + (s.views ?? 0), 0);
  const query = filterParams(filter).toString();
  const withParams = (extra: Record<string, string | undefined>) => {
    const next = new URLSearchParams(query);
    if (measure !== "reach") next.set("measure", measure);
    for (const [k, v] of Object.entries(extra)) {
      if (v) next.set(k, v);
      else next.delete(k);
    }
    const s = next.toString();
    return `/reports${s ? `?${s}` : ""}`;
  };
  const host = (await headers()).get("host") ?? "";
  const origin = `${host.startsWith("localhost") || host.startsWith("127.") ? "http" : "https"}://${host}`;

  // The span the charts cover: the filter, or from the first posted piece when there is no start date.
  const earliest = pieces.reduce((min, p) => (p.posted_at ? Math.min(min, Date.parse(p.posted_at)) : min), now);
  const rangeFrom = filter.from ? startOf(filter.from) : Math.min(earliest, now - 30 * DAY);
  const rangeTo = filter.to ? startOf(filter.to) + DAY - 1 : now;
  const trendBuckets = buckets(rangeFrom, rangeTo);
  const spark = sparkBuckets(rangeFrom, rangeTo);
  const sparkOf = (fn: (m: Metrics) => number) => seriesOver(pieces, spark, fn);
  const email = pieces.filter((p) => groupOf(p.channel) === "email");
  const social = pieces.filter((p) => groupOf(p.channel) === "social");
  const m = MEASURES[measure];

  const periodWord = periodDays ? `previous ${periodDays} days` : "previous period";
  const delta = (current: number, before: number | undefined, lowerIsBetter = false) =>
    prev && before !== undefined ? <DeltaBadge current={current} previous={before} lowerIsBetter={lowerIsBetter} period={periodWord} /> : undefined;
  const cpc = costPerConversion(all);
  const prevCpc = prev ? costPerConversion(prev) : null;

  const today = dateOnly(now);
  const ranges: [string, string | undefined][] = [
    ["7 days", dateOnly(now - 6 * DAY)],
    ["30 days", dateOnly(now - 29 * DAY)],
    ["90 days", dateOnly(now - 89 * DAY)],
    ["All time", undefined],
  ];

  return (
    <div className="min-w-0 space-y-4">
      <PageHeader
        title="Analytics"
        description={
          <>
            {filter.userId
              ? `Results for ${filter.userId === profile.id ? "your pieces" : (personName(filter.userId) ?? "one person")}.`
              : isAdmin || seesTeam
                ? "Results across the whole team."
                : "Results for everything that has been posted."}{" "}
            {filter.from || filter.to ? `Posted ${filter.from ?? "any time"} to ${filter.to ?? "today"}.` : "All time."}
          </>
        }
        actions={
          <form className="flex flex-wrap items-end gap-2 print:hidden">
            {measure !== "reach" && <input type="hidden" name="measure" value={measure} />}
            <div>
              <label className="eyebrow mb-1 block" htmlFor="from">
                From
              </label>
              <input id="from" name="from" type="date" className="input" defaultValue={filter.from} />
            </div>
            <div>
              <label className="eyebrow mb-1 block" htmlFor="to">
                To
              </label>
              <input id="to" name="to" type="date" className="input" defaultValue={filter.to} />
            </div>
            <div>
              <label className="eyebrow mb-1 block" htmlFor="campaign">
                Campaign
              </label>
              <select id="campaign" name="campaign" className="input" defaultValue={filter.campaign ?? ""}>
                <option value="">All campaigns</option>
                {(campaigns ?? []).map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
            {seesTeam && (
              <div>
                <label className="eyebrow mb-1 block" htmlFor="person">
                  Person
                </label>
                <select id="person" name="person" className="input" defaultValue={filter.userId ?? ""}>
                  <option value="">Everyone</option>
                  {(people ?? []).map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.full_name || p.email}
                    </option>
                  ))}
                </select>
              </div>
            )}
            <button className="btn">Apply</button>
            <a className="btn-secondary" href={`/api/reports/export${query ? `?${query}` : ""}`}>
              Export CSV
            </a>
            <PrintButton />
          </form>
        }
      />

      <nav aria-label="Date range" className="flex flex-wrap items-center gap-1.5 print:hidden">
        <span className="eyebrow mr-1">Range</span>
        {ranges.map(([label, from]) => {
          const active = from ? filter.from === from && (!filter.to || filter.to === today) : !filter.from && !filter.to;
          return (
            <Link
              key={label}
              href={withParams({ from, to: undefined })}
              aria-current={active ? "true" : undefined}
              className={`rounded-md border px-2.5 py-1 text-xs font-medium ${
                active ? "border-slate-300 bg-slate-100 text-white" : "border-slate-200 text-slate-500 hover:text-slate-800"
              }`}
            >
              {label}
            </Link>
          );
        })}
      </nav>

      <Notice ok={params.ok} error={params.error} />

      {pieces.length === 0 ? (
        <div className="panel py-12 text-center text-sm text-slate-500">
          Nothing has been posted in this period yet. Results appear here once pieces go out and their numbers are recorded.
        </div>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
            <StatTile
              label="Pieces posted"
              value={pieces.length}
              trend={countOver(pieces, spark)}
              delta={delta(pieces.length, previousPieces?.length)}
              note={`${measured} with results recorded`}
            />
            <StatTile label="People reached" value={reach(all)} trend={sparkOf(reach)} delta={delta(reach(all), prev ? reach(prev) : undefined)} note="Inboxes plus impressions" />
            <StatTile label="Clicks" value={all.clicks} trend={sparkOf((x) => x.clicks)} delta={delta(all.clicks, prev?.clicks)} />
            <StatTile label="Sign-ups" value={all.conversions} trend={sparkOf((x) => x.conversions)} delta={delta(all.conversions, prev?.conversions)} />
            <StatTile
              label="Spend"
              value={all.spend}
              format="money"
              trend={sparkOf((x) => x.spend)}
              note={prev ? `${fmt.money(prev.spend)} in the ${periodWord}` : undefined}
            />
            <StatTile
              label="Cost per sign-up"
              value={cpc}
              format="money"
              delta={cpc !== null && prevCpc !== null ? delta(cpc, prevCpc, true) : undefined}
              note={cpc === null ? "Needs spend and sign-ups" : undefined}
            />
          </div>
          {!prev && <p className="text-xs text-slate-500">Choose a start date or a range to compare with the previous period of the same length.</p>}

          <Panel
            title={`Results over time: ${m.label.toLowerCase()}`}
            action={
              <nav aria-label="Measure" className="flex flex-wrap gap-1 print:hidden">
                {(Object.keys(MEASURES) as Measure[]).map((key) => (
                  <Link
                    key={key}
                    href={withParams({ measure: key === "reach" ? undefined : key })}
                    aria-current={key === measure ? "true" : undefined}
                    scroll={false}
                    className={`rounded-md px-2.5 py-1 text-xs font-medium ${
                      key === measure ? "bg-slate-100 text-white ring-1 ring-inset ring-slate-300" : "text-slate-500 hover:text-slate-800"
                    }`}
                  >
                    {MEASURES[key].label}
                  </Link>
                ))}
              </nav>
            }
          >
            <TrendChart
              title={`${m.label} by ${trendBuckets.starts.length > 1 && trendBuckets.starts[1] - trendBuckets.starts[0] > DAY ? "week" : "day"} posted, email and social`}
              labels={trendBuckets.labels}
              series={[
                { name: "Social", slot: GROUP_SLOT.social, values: seriesOver(social, trendBuckets, m.value) },
                { name: "Email", slot: GROUP_SLOT.email, values: seriesOver(email, trendBuckets, m.value) },
              ]}
            />
            <p className="mt-1 text-xs text-slate-500">Counted on the day each piece was posted, for pieces with results recorded.</p>
          </Panel>

          <Panel title="Channel performance against industry averages">
            <div className="grid gap-6 lg:grid-cols-2">
              {groups.map((g) => (
                <div key={g.group} className="min-w-0">
                  <div className="mb-3 flex items-baseline justify-between gap-2">
                    <h3 className="text-sm font-semibold text-white">{GROUP_NAMES[g.group]}</h3>
                    <span className="text-xs text-slate-500">
                      {g.pieces} posted, {g.measured} with results
                    </span>
                  </div>
                  {g.measured === 0 ? (
                    <p className="rounded-lg border border-dashed border-slate-200 py-6 text-center text-sm text-slate-500">
                      No results recorded yet.{" "}
                      <Link href="/reports/results" className="font-medium text-slate-900 underline">
                        Enter results
                      </Link>
                    </p>
                  ) : (
                    <ul className="space-y-4">
                      {(Object.keys(g.rates) as RateKey[]).map((key) => {
                        const ours = g.rates[key] ?? null;
                        const benchmark = benchmarks.find((b) => b.channel_group === g.group && b.metric === key);
                        const diff = ours !== null && benchmark ? ours - benchmark.value : null;
                        const good = diff === null ? null : LOWER_IS_BETTER.includes(key) ? diff <= 0 : diff >= 0;
                        const Icon = diff === null ? Minus : diff >= 0 ? TrendingUp : TrendingDown;
                        return (
                          <li key={key} className="min-w-0">
                            <div className="mb-1 flex flex-wrap items-baseline justify-between gap-x-3">
                              <p className="text-sm">
                                <span className="font-medium text-slate-900">{RATE_LABELS[key]}</span>{" "}
                                <span className="text-xs text-slate-500">{RATE_DEFINITIONS[g.group][key]}</span>
                              </p>
                              <p
                                className={`inline-flex items-center gap-1 text-xs font-medium ${
                                  good === null ? "text-slate-500" : good ? "text-emerald-700" : "text-red-700"
                                }`}
                              >
                                <Icon className="size-3.5" aria-hidden />
                                {diff === null
                                  ? benchmark
                                    ? "No data"
                                    : "No benchmark set"
                                  : `${diff >= 0 ? "+" : "−"}${Math.abs(diff).toFixed(1)} pts ${good ? "better" : "worse"}`}
                              </p>
                            </div>
                            {ours === null ? (
                              <p className="text-xs text-slate-500">Not enough results to work this out.</p>
                            ) : (
                              <BarList
                                title={`${GROUP_NAMES[g.group]} ${RATE_LABELS[key].toLowerCase()} against the industry average`}
                                format="pct"
                                rows={[{ label: "SAVI", value: ours, slot: GROUP_SLOT[g.group], note: RATE_DEFINITIONS[g.group][key] }]}
                                benchmark={
                                  benchmark
                                    ? { label: `Industry average${benchmark.source ? ` (${benchmark.source})` : ""}`, value: benchmark.value }
                                    : undefined
                                }
                              />
                            )}
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </div>
              ))}
            </div>
          </Panel>

          <Panel title="Campaigns compared" flush>
            <div className="overflow-x-auto">
              <table className="data-table min-w-[720px]">
                <thead>
                  <tr>
                    <th>Campaign</th>
                    {["Pieces", "Reached", "Clicks", "Click rate", "Sign-ups", "Sign-ups per click", "Spend", "Cost per sign-up"].map((h) => (
                      <th key={h} className="num">
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {campaignRows.map((c) => (
                    <tr key={c.id ?? "none"}>
                      <td className="font-medium text-slate-900">
                        {c.id ? (
                          <Link href={`/campaigns/${c.id}`} className="hover:underline">
                            {c.name}
                          </Link>
                        ) : (
                          <span className="text-slate-500">{c.name}</span>
                        )}
                      </td>
                      <td className="num">{c.pieces}</td>
                      <td className="num">{fmt.int(c.reach)}</td>
                      <td className="num">{fmt.int(c.total.clicks)}</td>
                      <td className="num">{fmt.pct(c.clickRate)}</td>
                      <td className="num font-semibold text-white">{fmt.int(c.total.conversions)}</td>
                      <td className="num">{fmt.pct(c.conversionRate)}</td>
                      <td className="num">{fmt.money(c.total.spend)}</td>
                      <td className="num">{fmt.money(c.costPerConversion)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Panel>

          <div className="grid gap-4 lg:grid-cols-2">
            <Panel title="Top pieces" flush>
              {best.length === 0 ? (
                <p className="panel-body text-sm text-slate-500">Not enough results yet to rank pieces.</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th className="w-8">#</th>
                        <th>Piece</th>
                        <th className="num">Sign-ups</th>
                        <th className="num">Clicks</th>
                        <th className="num">Click rate</th>
                      </tr>
                    </thead>
                    <tbody>
                      {best.map(({ piece, clickRate }, index) => (
                        <tr key={piece.id}>
                          <td className="tabular-nums text-slate-500">{index + 1}</td>
                          <td className="min-w-0">
                            <Link href={`/library/${piece.id}`} className="font-medium text-slate-900 hover:underline">
                              {piece.title}
                            </Link>
                            <span className="block text-xs text-slate-500">
                              {channelLabel(piece.channel)} · {piece.campaign_name ?? "No campaign"}
                            </span>
                          </td>
                          <td className="num font-semibold text-white">{fmt.int(piece.metrics!.conversions)}</td>
                          <td className="num">{fmt.int(piece.metrics!.clicks)}</td>
                          <td className="num">{fmt.pct(clickRate)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Panel>

            <Panel title="Web pages" action={<span className="text-xs tabular-nums text-slate-500">{fmt.int(pageViews)} visits, all time</span>} flush>
              {!sites?.length ? (
                <p className="panel-body text-sm text-slate-500">No pages are published yet.</p>
              ) : (
                <div className="max-h-80 overflow-auto">
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th>Page</th>
                        <th className="num">Visits</th>
                      </tr>
                    </thead>
                    <tbody>
                      {sites.map((s) => (
                        <tr key={s.slug}>
                          <td className="max-w-0 truncate text-slate-900">
                            {s.name} <span className="font-mono text-xs text-slate-500">/s/{s.slug}</span>
                          </td>
                          <td className="num">{fmt.int(s.views)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              <p className="border-t border-slate-200 px-5 py-2.5 text-xs text-slate-500">
                Counts every load of the page, including repeat visits and automated ones.
              </p>
            </Panel>
          </div>

          {unmeasured.length > 0 && (
            <Panel
              title="Waiting for results"
              className="print:hidden"
              action={
                <Link href={`/reports/results${filter.campaign ? `?campaign=${filter.campaign}` : ""}`} className="btn-secondary !text-xs">
                  Enter results in bulk
                </Link>
              }
            >
              <p className="text-sm text-slate-600">
                These have gone out but have no numbers yet, so they are missing from the figures above. Open one to add its
                numbers, or{" "}
                <Link href="/reports/results" className="font-medium text-slate-900 underline">
                  enter results for many pieces at once
                </Link>
                .
              </p>
              <ul className="mt-3 flex flex-wrap gap-2">
                {unmeasured.map((p) => (
                  <li key={p.id}>
                    <Link href={`/library/${p.id}`} className="btn-secondary !text-xs">
                      {p.title}
                    </Link>
                  </li>
                ))}
              </ul>
            </Panel>
          )}

          <Link
            href={`/insights${query ? `?${query}` : ""}`}
            className="panel group flex items-center gap-4 p-5 transition-colors hover:border-slate-300 print:hidden"
          >
            <span className="flex size-10 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-slate-100 text-slate-700">
              <Lightbulb className="size-5" aria-hidden />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block font-display font-semibold text-white">Open Insights</span>
              <span className="block text-sm text-slate-500">
                An AI reading of these results: what worked, what did not, and what to try next.
              </span>
            </span>
            <ArrowRight className="size-5 shrink-0 text-slate-500 transition-transform group-hover:translate-x-0.5" aria-hidden />
          </Link>
        </>
      )}

      <Panel title="Industry averages" className="print:hidden">
        <p className="max-w-3xl text-sm text-slate-600">
          The figures SAVI compares itself against. Update them whenever a new study comes out: change the number, note
          where it came from, and save. Use a source for nonprofits, such as the yearly M+R Benchmarks study or your
          email platform&apos;s published averages. Clear a number to remove it.
        </p>
        {canEditBenchmarks ? (
          <form action={saveBenchmarks} className="mt-4 space-y-5">
            {(["email", "social"] as const).map((group) => (
              <fieldset key={group} className="rounded-lg border border-slate-200">
                <legend className="eyebrow ml-3 px-1">{GROUP_NAMES[group]}</legend>
                <div className="divide-y divide-slate-200">
                  {(Object.keys(RATE_DEFINITIONS[group]) as RateKey[]).map((metric) => {
                    const current = benchmarks.find((b) => b.channel_group === group && b.metric === metric);
                    const field = `${group}__${metric}`;
                    return (
                      <div key={metric} className="grid gap-2 px-3 py-2.5 sm:grid-cols-[minmax(0,220px)_110px_minmax(0,1fr)] sm:items-center">
                        <label htmlFor={`value__${field}`} className="text-sm">
                          <span className="font-medium text-slate-900">{RATE_LABELS[metric]}</span>
                          <span className="block text-xs text-slate-500">{RATE_DEFINITIONS[group][metric]}</span>
                        </label>
                        <div className="relative">
                          <input
                            id={`value__${field}`}
                            name={`value__${field}`}
                            className="input pr-7 tabular-nums"
                            inputMode="decimal"
                            defaultValue={current ? String(current.value) : ""}
                            placeholder="Not set"
                          />
                          <span className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-sm text-slate-400">%</span>
                        </div>
                        <div>
                          <input
                            name={`source__${field}`}
                            className="input"
                            aria-label={`Source for ${GROUP_NAMES[group]} ${RATE_LABELS[metric]}`}
                            defaultValue={current?.source ?? ""}
                            placeholder="Source, e.g. M+R Benchmarks 2026, nonprofits"
                          />
                          {current?.updated_at && (
                            <p className="hint">
                              Last changed {shortDate.format(new Date(current.updated_at))}
                              {current.updated_by_name ? ` by ${current.updated_by_name}` : ""}
                            </p>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </fieldset>
            ))}
            <button className="btn">Save industry averages</button>
          </form>
        ) : (
          <p className="mt-3 text-sm text-slate-500">You do not have permission to change these.</p>
        )}

        {history.length > 0 && (
          <details className="mt-4 border-t border-slate-200 pt-3 text-sm">
            <summary className="cursor-pointer font-medium text-slate-700">Recent changes</summary>
            <ul className="mt-2 space-y-1 text-slate-600">
              {history.map((h) => (
                <li key={h.id}>
                  <span className="tabular-nums text-slate-500">{shortDate.format(new Date(h.changed_at))}</span>: {h.changed_by_name ?? "Someone"}{" "}
                  {h.value === null
                    ? `removed ${GROUP_NAMES[h.channel_group].toLowerCase()} ${RATE_LABELS[h.metric as RateKey].toLowerCase()} (was ${fmt.pct(h.previous_value)})`
                    : `set ${GROUP_NAMES[h.channel_group].toLowerCase()} ${RATE_LABELS[h.metric as RateKey].toLowerCase()} to ${fmt.pct(h.value)}${
                        h.previous_value !== null ? ` (was ${fmt.pct(h.previous_value)})` : ""
                      }${h.source ? `, source: ${h.source}` : ""}`}
                </li>
              ))}
            </ul>
          </details>
        )}
      </Panel>

      {can(profile, "integrations.manage") && (
        <Panel title="Bring results in automatically" className="print:hidden">
          <DataLink origin={origin} />
        </Panel>
      )}
    </div>
  );
}
