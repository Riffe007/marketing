import { headers } from "next/headers";
import Link from "next/link";
import { Notice } from "@/components/notice";
import { DataLink, Insights, PrintButton } from "@/components/report-tools";
import { requireProfile } from "@/lib/auth";
import { channelLabel } from "@/lib/channels";
import { can } from "@/lib/policy";
import { loadBenchmarkHistory, loadBenchmarks, loadPieces, readFilter } from "@/lib/report-data";
import {
  RATE_DEFINITIONS,
  RATE_LABELS,
  byCampaign,
  byGroup,
  costPerConversion,
  fmt,
  reach,
  topPieces,
  total,
  type RateKey,
} from "@/lib/reports";
import { saveBenchmarks } from "../report-actions";

const shortDate = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "America/New_York" });
const GROUP_NAMES = { email: "Email and newsletters", social: "Social posts" };
/** For these, a lower number than the benchmark is the good direction. */
const LOWER_IS_BETTER: RateKey[] = ["unsubscribe_rate"];

export default async function ReportsPage({ searchParams }: PageProps<"/reports">) {
  const { supabase, profile } = await requireProfile();
  const params = await searchParams;
  const filter = readFilter(params);
  const isAdmin = can(profile, "models.manage");

  const canEditBenchmarks = can(profile, "benchmarks.edit");
  const [pieces, benchmarks, history, { data: campaigns }, { data: sites }] = await Promise.all([
    loadPieces(supabase, filter),
    loadBenchmarks(supabase),
    loadBenchmarkHistory(supabase),
    supabase.from("campaigns").select("id, name").order("created_at", { ascending: false }),
    supabase.from("sites").select("name, slug, views").not("published_html", "is", null).order("views", { ascending: false }),
  ]);

  const all = total(pieces);
  const measured = pieces.filter((p) => p.metrics).length;
  const unmeasured = pieces.filter((p) => !p.metrics).slice(0, 8);
  const groups = byGroup(pieces);
  const campaignRows = byCampaign(pieces);
  const best = topPieces(pieces);
  const pageViews = (sites ?? []).reduce((sum, s) => sum + (s.views ?? 0), 0);
  const query = new URLSearchParams(Object.entries(filter).filter(([, v]) => v) as [string, string][]).toString();
  const host = (await headers()).get("host") ?? "";
  const origin = `${host.startsWith("localhost") || host.startsWith("127.") ? "http" : "https"}://${host}`;

  const tiles: [string, string, string?][] = [
    ["Pieces posted", fmt.int(pieces.length), `${measured} with results recorded`],
    ["People reached", fmt.int(reach(all)), "Inboxes plus impressions"],
    ["Clicks", fmt.int(all.clicks)],
    ["Sign-ups", fmt.int(all.conversions)],
    ["Spend", fmt.money(all.spend)],
    ["Cost per sign-up", fmt.money(costPerConversion(all))],
    ["Web page visits", fmt.int(pageViews), "All published pages, all time"],
  ];

  return (
    <div className="min-w-0 space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <div className="mr-auto">
          <h1 className="text-2xl font-semibold text-brand">Reports</h1>
          <p className="mt-1 text-sm text-slate-600">
            {isAdmin || can(profile, "content.viewAll") ? "Results across the whole team." : "Results for everything that has been posted."}{" "}
            {filter.from || filter.to ? `Posted ${filter.from ?? "any time"} to ${filter.to ?? "today"}.` : "All time."}
          </p>
        </div>
        <form className="flex flex-wrap items-end gap-2 print:hidden">
          <div>
            <label className="label" htmlFor="from">
              From
            </label>
            <input id="from" name="from" type="date" className="input" defaultValue={filter.from} />
          </div>
          <div>
            <label className="label" htmlFor="to">
              To
            </label>
            <input id="to" name="to" type="date" className="input" defaultValue={filter.to} />
          </div>
          <div>
            <label className="label" htmlFor="campaign">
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
          <button className="btn">Show</button>
          <a className="btn-secondary" href={`/api/reports/export${query ? `?${query}` : ""}`}>
            Download spreadsheet
          </a>
          <PrintButton />
        </form>
      </div>
      <Notice ok={params.ok} error={params.error} />

      {pieces.length === 0 ? (
        <div className="card py-12 text-center text-sm text-slate-500">
          Nothing has been posted in this period yet. Results appear here once pieces go out and their numbers are recorded.
        </div>
      ) : (
        <>
          <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4 xl:grid-cols-7">
            {tiles.map(([label, value, note]) => (
              <div key={label} className="card p-4">
                <dt className="text-xs font-medium uppercase tracking-wide text-slate-500">{label}</dt>
                <dd className="mt-1 text-2xl font-semibold text-slate-900">{value}</dd>
                {note && <dd className="text-xs text-slate-500">{note}</dd>}
              </div>
            ))}
          </dl>

          <div className="grid gap-4 lg:grid-cols-2">
            {groups.map((g) => (
              <section key={g.group} className="card min-w-0">
                <h2 className="font-semibold text-brand">{GROUP_NAMES[g.group]}</h2>
                <p className="text-xs text-slate-500">
                  {g.pieces} posted, {g.measured} with results
                </p>
                {g.measured === 0 ? (
                  <p className="mt-3 text-sm text-slate-500">No results recorded yet.</p>
                ) : (
                  <div className="mt-3 overflow-x-auto">
                    <table className="w-full min-w-96 text-left text-sm">
                      <thead className="text-xs uppercase tracking-wide text-slate-500">
                        <tr>
                          <th className="py-1 pr-3 font-medium">Measure</th>
                          <th className="py-1 pr-3 text-right font-medium">SAVI</th>
                          <th className="py-1 pr-3 text-right font-medium">Benchmark</th>
                          <th className="py-1 text-right font-medium">Difference</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {(Object.keys(g.rates) as RateKey[]).map((key) => {
                          const ours = g.rates[key] ?? null;
                          const benchmark = benchmarks.find((b) => b.channel_group === g.group && b.metric === key);
                          const diff = ours !== null && benchmark ? ours - benchmark.value : null;
                          const good = diff === null ? null : LOWER_IS_BETTER.includes(key) ? diff <= 0 : diff >= 0;
                          return (
                            <tr key={key}>
                              <td className="py-2 pr-3">
                                <span className="font-medium text-slate-900">{RATE_LABELS[key]}</span>
                                <span className="block text-xs text-slate-500">{RATE_DEFINITIONS[g.group][key]}</span>
                              </td>
                              <td className="py-2 pr-3 text-right font-semibold text-slate-900">{fmt.pct(ours)}</td>
                              <td className="py-2 pr-3 text-right text-slate-700">
                                {benchmark ? (
                                  <>
                                    {fmt.pct(benchmark.value)}
                                    <span className="block text-xs text-slate-500">{benchmark.source}</span>
                                  </>
                                ) : (
                                  <span className="text-xs text-slate-400">Not set</span>
                                )}
                              </td>
                              <td className={`py-2 text-right font-medium ${good === null ? "text-slate-400" : good ? "text-emerald-700" : "text-red-700"}`}>
                                {diff === null ? "–" : `${diff >= 0 ? "+" : "−"}${Math.abs(diff).toFixed(1)} pts ${good ? "better" : "worse"}`}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            ))}
          </div>

          <section className="card min-w-0">
            <h2 className="font-semibold text-brand">Campaigns compared</h2>
            <div className="mt-3 overflow-x-auto">
              <table className="w-full min-w-[640px] text-left text-sm">
                <thead className="text-xs uppercase tracking-wide text-slate-500">
                  <tr>
                    <th className="py-1 pr-3 font-medium">Campaign</th>
                    {["Pieces", "Reached", "Clicks", "Click rate", "Sign-ups", "Sign-ups per click", "Spend", "Cost per sign-up"].map((h) => (
                      <th key={h} className="py-1 pl-3 text-right font-medium">
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {campaignRows.map((c) => (
                    <tr key={c.id ?? "none"}>
                      <td className="py-2 pr-3 font-medium text-slate-900">
                        {c.id ? (
                          <Link href={`/campaigns/${c.id}`} className="hover:underline">
                            {c.name}
                          </Link>
                        ) : (
                          c.name
                        )}
                      </td>
                      <td className="py-2 pl-3 text-right">{c.pieces}</td>
                      <td className="py-2 pl-3 text-right">{fmt.int(c.reach)}</td>
                      <td className="py-2 pl-3 text-right">{fmt.int(c.total.clicks)}</td>
                      <td className="py-2 pl-3 text-right">{fmt.pct(c.clickRate)}</td>
                      <td className="py-2 pl-3 text-right font-semibold">{fmt.int(c.total.conversions)}</td>
                      <td className="py-2 pl-3 text-right">{fmt.pct(c.conversionRate)}</td>
                      <td className="py-2 pl-3 text-right">{fmt.money(c.total.spend)}</td>
                      <td className="py-2 pl-3 text-right">{fmt.money(c.costPerConversion)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <div className="grid gap-4 lg:grid-cols-2">
            <section className="card min-w-0">
              <h2 className="font-semibold text-brand">What worked best</h2>
              {best.length === 0 ? (
                <p className="mt-3 text-sm text-slate-500">Not enough results yet to rank pieces.</p>
              ) : (
                <ol className="mt-3 space-y-2">
                  {best.map(({ piece, clickRate }, index) => (
                    <li key={piece.id} className="flex gap-3 text-sm">
                      <span className="font-semibold text-slate-400">{index + 1}</span>
                      <span className="min-w-0 flex-1">
                        <Link href={`/library/${piece.id}`} className="font-medium text-slate-900 hover:underline">
                          {piece.title}
                        </Link>
                        <span className="block text-xs text-slate-500">
                          {channelLabel(piece.channel)} · {piece.campaign_name ?? "No campaign"} · {fmt.int(piece.metrics!.conversions)} sign-ups,{" "}
                          {fmt.int(piece.metrics!.clicks)} clicks ({fmt.pct(clickRate)} of those reached)
                        </span>
                      </span>
                    </li>
                  ))}
                </ol>
              )}
            </section>

            <section className="card min-w-0">
              <h2 className="font-semibold text-brand">Web pages</h2>
              {!sites?.length ? (
                <p className="mt-3 text-sm text-slate-500">No pages are published yet.</p>
              ) : (
                <ul className="mt-3 divide-y divide-slate-100 text-sm">
                  {sites.map((s) => (
                    <li key={s.slug} className="flex justify-between gap-3 py-1.5">
                      <span className="truncate text-slate-900">{s.name}</span>
                      <span className="shrink-0 text-slate-600">{fmt.int(s.views)} visits</span>
                    </li>
                  ))}
                </ul>
              )}
              <p className="mt-2 text-xs text-slate-500">Counts every load of the page, including repeat visits and automated ones.</p>
            </section>
          </div>

          {unmeasured.length > 0 && (
            <section className="card print:hidden">
              <h2 className="font-semibold text-brand">Waiting for results</h2>
              <p className="text-sm text-slate-600">These have gone out but have no numbers yet, so they are missing from the figures above.</p>
              <ul className="mt-2 flex flex-wrap gap-2">
                {unmeasured.map((p) => (
                  <li key={p.id}>
                    <Link href={`/library/${p.id}`} className="btn-secondary !text-xs">
                      {p.title}
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          )}

          <Insights filter={filter} />
        </>
      )}

      <section className="card min-w-0 print:hidden">
        <h2 className="font-semibold text-brand">Industry averages</h2>
        <p className="mt-1 max-w-3xl text-sm text-slate-600">
          The figures SAVI compares itself against. Update them whenever a new study comes out: change the number, note
          where it came from, and save. Use a source for nonprofits, such as the yearly M+R Benchmarks study or your
          email platform&apos;s published averages. Clear a number to remove it.
        </p>
        {canEditBenchmarks ? (
          <form action={saveBenchmarks} className="mt-3 space-y-4">
            {(["email", "social"] as const).map((group) => (
              <fieldset key={group}>
                <legend className="label">{GROUP_NAMES[group]}</legend>
                <div className="space-y-2">
                  {(Object.keys(RATE_DEFINITIONS[group]) as RateKey[]).map((metric) => {
                    const current = benchmarks.find((b) => b.channel_group === group && b.metric === metric);
                    const field = `${group}__${metric}`;
                    return (
                      <div key={metric} className="grid gap-2 sm:grid-cols-[minmax(0,220px)_110px_minmax(0,1fr)] sm:items-center">
                        <label htmlFor={`value__${field}`} className="text-sm">
                          <span className="font-medium text-slate-900">{RATE_LABELS[metric]}</span>
                          <span className="block text-xs text-slate-500">{RATE_DEFINITIONS[group][metric]}</span>
                        </label>
                        <div className="relative">
                          <input
                            id={`value__${field}`}
                            name={`value__${field}`}
                            className="input pr-7"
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
                  {shortDate.format(new Date(h.changed_at))}: {h.changed_by_name ?? "Someone"}{" "}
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
      </section>

      {can(profile, "integrations.manage") && (
        <section className="card min-w-0 print:hidden">
          <h2 className="font-semibold text-brand">Bring results in automatically</h2>
          <div className="mt-2">
            <DataLink origin={origin} />
          </div>
        </section>
      )}
    </div>
  );
}
