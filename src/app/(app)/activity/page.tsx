import Link from "next/link";
import { notFound } from "next/navigation";
import { AlertTriangle, Ban, CheckCircle2, XCircle } from "lucide-react";
import { PageHeader, Panel, StatTile } from "@/components/charts/figures";
import { TrendChart } from "@/components/charts/trend-chart";
import { requireProfile } from "@/lib/auth";
import { buckets } from "@/lib/monitoring";
import { can } from "@/lib/policy";

const when = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
  timeZone: "America/New_York",
});
const int = (n: number) => Math.round(n).toLocaleString("en-US");

const DAY = 86400000;
/** Server components render once per request, so reading the clock here is stable for the page. */
const requestTime = () => Date.now();
const daysAgo = (days: number) => new Date(requestTime() - days * DAY).toISOString();
const duration = (ms: number | null) => (ms === null ? "–" : ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`);

type Person = { full_name: string | null; email: string } | null;
const nameOf = (p: unknown) => (p as Person)?.full_name ?? (p as Person)?.email ?? "Unknown";

/** Groups of event types, for the filter. Each matches events whose type starts with the prefix. */
const AREAS: [string, string][] = [
  ["", "Everything"],
  ["content.", "Approvals"],
  ["agent.", "Agents"],
  ["site.", "Websites"],
  ["campaign.", "Campaigns"],
  ["provider.", "AI keys"],
  ["integration.", "Integrations"],
  ["api.", "API connections"],
  ["benchmarks.", "Industry averages"],
  ["publish.", "Publishing"],
];

/** Turns an event type like "content.request-changes" into "Content: request changes". */
const describe = (type: string) => {
  const [area, ...rest] = type.split(".");
  return `${area.charAt(0).toUpperCase()}${area.slice(1)}: ${rest.join(" ").replace(/-/g, " ")}`;
};

export default async function ActivityPage({ searchParams }: PageProps<"/activity">) {
  const { supabase, profile } = await requireProfile();
  if (!can(profile, "activity.view")) notFound();
  const params = await searchParams;
  const area = typeof params.area === "string" && AREAS.some(([p]) => p === params.area) ? params.area : "";
  const since = daysAgo(30);

  let events = supabase
    .from("audit_log")
    .select("id, at, type, detail, ok, profiles(full_name, email)")
    .order("at", { ascending: false })
    .limit(100);
  if (area) events = events.like("type", `${area}%`);

  const now = requestTime();
  const [{ data: log }, { data: usage }, { data: publishing }, { data: runs, error: runsError }, { data: runs14 }] = await Promise.all([
    events,
    supabase
      .from("ai_usage")
      .select("feature, model, input_chars, output_chars, input_tokens, output_tokens, units, profiles(full_name, email)")
      .gte("at", since)
      .limit(5000),
    supabase.from("publish_log").select("id, at, channel, ok, detail, content_item_id").order("at", { ascending: false }).limit(20),
    supabase
      .from("scheduler_runs")
      .select("id, at, duration_ms, due, sent, failed, gave_up, automations_started, automations_failed, blocked_reason, ok")
      .order("at", { ascending: false })
      .limit(20),
    // The scheduler runs every ten minutes: about 2,000 runs in 14 days.
    supabase.from("scheduler_runs").select("at, sent, failed").gte("at", daysAgo(14)).order("at", { ascending: false }).limit(3000),
  ]);

  // Sends per day for the last 14 days.
  const days = buckets(now - 13 * DAY, now);
  const sentPerDay = days.starts.map(() => 0);
  const failedPerDay = days.starts.map(() => 0);
  for (const r of runs14 ?? []) {
    const i = Math.floor((Date.parse(r.at) - days.starts[0]) / DAY);
    if (i < 0 || i >= sentPerDay.length) continue;
    sentPerDay[i] += r.sent ?? 0;
    failedPerDay[i] += r.failed ?? 0;
  }
  const last = runs?.[0];
  const minutesAgo = last ? Math.round((now - Date.parse(last.at)) / 60000) : null;
  const runsWithErrors = (runs ?? []).filter((r) => !r.ok).length;

  // Tokens are exact when the provider reported them; otherwise estimated at four characters each.
  const tokens = (u: NonNullable<typeof usage>[number]) =>
    (u.input_tokens ?? u.input_chars / 4) + (u.output_tokens ?? u.output_chars / 4);
  const tally = (key: (u: NonNullable<typeof usage>[number]) => string) => {
    const rows = new Map<string, { calls: number; tokens: number; images: number; videoSeconds: number }>();
    for (const u of usage ?? []) {
      const row = rows.get(key(u)) ?? { calls: 0, tokens: 0, images: 0, videoSeconds: 0 };
      row.calls++;
      row.tokens += tokens(u);
      if (u.feature === "image") row.images += Number(u.units ?? 0);
      if (u.feature === "video") row.videoSeconds += Number(u.units ?? 0);
      rows.set(key(u), row);
    }
    return [...rows.entries()].sort((a, b) => b[1].calls - a[1].calls);
  };

  const usageTable = (title: string, rows: ReturnType<typeof tally>, first: string) => (
    <Panel title={title} flush>
      {rows.length === 0 ? (
        <p className="panel-body text-sm text-slate-500">No AI use in the last 30 days.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="data-table min-w-96">
            <thead>
              <tr>
                <th>{first}</th>
                {["Requests", "Words processed (approx.)", "Images", "Video seconds"].map((h) => (
                  <th key={h} className="num">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map(([name, r]) => (
                <tr key={name}>
                  <td className="font-medium capitalize text-slate-900">{name.replace(/-/g, " ")}</td>
                  <td className="num">{int(r.calls)}</td>
                  <td className="num">{int(r.tokens * 0.75)}</td>
                  <td className="num">{int(r.images)}</td>
                  <td className="num">{int(r.videoSeconds)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Panel>
  );

  return (
    <div className="min-w-0 space-y-4">
      <PageHeader
        title="Activity"
        description="A permanent record of what has been done in the hub, how much the AI is being used, and what the scheduler has sent. Entries cannot be edited or removed."
      />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatTile
          label="Minutes since last run"
          value={minutesAgo}
          note={
            minutesAgo === null
              ? "Has never run"
              : minutesAgo > 30
                ? "Overdue: it should run every 10 minutes"
                : "Runs every 10 minutes"
          }
        />
        <StatTile label="Sent, last 14 days" value={sentPerDay.reduce((a, b) => a + b, 0)} trend={sentPerDay} />
        <StatTile label="Failed sends, last 14 days" value={failedPerDay.reduce((a, b) => a + b, 0)} trend={failedPerDay} />
        <StatTile label="Runs with errors" value={runsWithErrors} note={`Of the last ${runs?.length ?? 0} runs`} />
      </div>

      <div className="grid gap-4 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <Panel title="Scheduler runs" action={<span className="text-xs text-slate-500">Latest 20 · US Eastern</span>} flush>
          {runsError ? (
            <p className="panel-body text-sm text-red-700">Could not load scheduler runs: {runsError.message}</p>
          ) : !runs?.length ? (
            <p className="panel-body text-sm text-slate-500">The scheduler has not run yet. It runs every 10 minutes once it is turned on under Settings.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="data-table min-w-[760px]">
                <thead>
                  <tr>
                    <th>When</th>
                    <th>Result</th>
                    <th className="num">Due</th>
                    <th className="num">Sent</th>
                    <th className="num">Failed</th>
                    <th className="num">Gave up</th>
                    <th className="num">Automations</th>
                    <th className="num">Took</th>
                  </tr>
                </thead>
                <tbody>
                  {runs.map((r) => {
                    const state = r.blocked_reason ? "blocked" : r.ok ? "ok" : "errors";
                    return (
                      <tr key={r.id}>
                        <td className="whitespace-nowrap tabular-nums text-slate-600">{when.format(new Date(r.at))}</td>
                        <td>
                          <span
                            className={`inline-flex items-center gap-1 text-xs font-medium ${
                              state === "ok" ? "text-emerald-700" : state === "blocked" ? "text-amber-900" : "text-red-700"
                            }`}
                          >
                            {state === "ok" ? (
                              <CheckCircle2 className="size-3.5" aria-hidden />
                            ) : state === "blocked" ? (
                              <Ban className="size-3.5" aria-hidden />
                            ) : (
                              <AlertTriangle className="size-3.5" aria-hidden />
                            )}
                            {state === "ok" ? "OK" : state === "blocked" ? "Blocked" : "Errors"}
                          </span>
                          {r.blocked_reason && <span className="block max-w-64 truncate text-xs text-slate-500" title={r.blocked_reason}>{r.blocked_reason}</span>}
                        </td>
                        <td className="num">{int(r.due)}</td>
                        <td className="num text-white">{int(r.sent)}</td>
                        <td className={`num ${r.failed ? "text-red-700" : ""}`}>{int(r.failed)}</td>
                        <td className={`num ${r.gave_up ? "text-red-700" : ""}`}>{int(r.gave_up)}</td>
                        <td className="num">
                          {int(r.automations_started)}
                          {r.automations_failed ? <span className="text-red-700"> ({int(r.automations_failed)} failed)</span> : null}
                        </td>
                        <td className="num text-slate-500">{duration(r.duration_ms)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </Panel>

        <Panel title="Pieces sent per day, last 14 days">
          <TrendChart title="Pieces sent by the scheduler per day, last 14 days" labels={days.labels} series={[{ name: "Sent", slot: 1, values: sentPerDay }]} height={200} />
          <p className="mt-1 text-xs text-slate-500">Days are UTC.</p>
        </Panel>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        {usageTable("AI use by person, last 30 days", tally((u) => nameOf(u.profiles)), "Person")}
        {usageTable("AI use by feature, last 30 days", tally((u) => u.feature), "Feature")}
      </div>
      <p className="text-xs text-slate-500">
        Word counts are estimates from the length of what was sent and received, unless the AI provider reported exact
        figures. Use your provider&apos;s billing page for actual cost.
      </p>

      <Panel
        title="What happened"
        action={
          <nav aria-label="Filter by area" className="flex flex-wrap justify-end gap-1">
            {AREAS.map(([prefix, label]) => (
              <Link
                key={label}
                href={prefix ? `/activity?area=${encodeURIComponent(prefix)}` : "/activity"}
                aria-current={area === prefix ? "true" : undefined}
                className={`rounded-md px-2.5 py-1 text-xs font-medium ${
                  area === prefix ? "bg-slate-100 text-white ring-1 ring-inset ring-slate-300" : "text-slate-500 hover:text-slate-800"
                }`}
              >
                {label}
              </Link>
            ))}
          </nav>
        }
        flush
      >
        {!log?.length ? (
          <p className="panel-body text-sm text-slate-500">Nothing recorded yet.</p>
        ) : (
          <ul className="divide-y divide-slate-200 text-sm">
            {log.map((event) => (
              <li key={event.id} className="px-5 py-2.5 hover:bg-slate-50">
                <details>
                  <summary className="flex cursor-pointer flex-wrap items-baseline gap-x-3 gap-y-0.5">
                    <span className="w-36 shrink-0 font-mono text-xs tabular-nums text-slate-500">{when.format(new Date(event.at))}</span>
                    <span className="font-medium text-slate-900">{describe(event.type)}</span>
                    {event.ok === false && (
                      <span className="inline-flex items-center gap-1 rounded bg-red-50 px-1.5 text-xs font-medium text-red-700 ring-1 ring-inset ring-red-200">
                        <XCircle className="size-3" aria-hidden />
                        Failed
                      </span>
                    )}
                    <span className="ml-auto text-xs text-slate-500">{nameOf(event.profiles)}</span>
                  </summary>
                  <pre className="mt-2 max-h-64 overflow-auto whitespace-pre-wrap break-words rounded-md border border-slate-200 bg-black/30 p-3 font-mono text-xs text-slate-700">
                    {JSON.stringify(event.detail, null, 2)}
                  </pre>
                </details>
              </li>
            ))}
          </ul>
        )}
        <p className="border-t border-slate-200 px-5 py-2.5 text-xs text-slate-500">Showing the latest 100. Times are US Eastern.</p>
      </Panel>

      <Panel title="Publish log" action={<span className="text-xs text-slate-500">Latest 20</span>} flush>
        {!publishing?.length ? (
          <p className="panel-body text-sm text-slate-500">The scheduler has not sent anything yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="data-table min-w-[640px]">
              <thead>
                <tr>
                  <th>When</th>
                  <th>Result</th>
                  <th>Channel</th>
                  <th>Detail</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {publishing.map((row) => (
                  <tr key={row.id}>
                    <td className="whitespace-nowrap tabular-nums text-slate-600">{when.format(new Date(row.at))}</td>
                    <td>
                      <span className={`inline-flex items-center gap-1 text-xs font-medium ${row.ok ? "text-emerald-700" : "text-red-700"}`}>
                        {row.ok ? <CheckCircle2 className="size-3.5" aria-hidden /> : <XCircle className="size-3.5" aria-hidden />}
                        {row.ok ? "Sent" : "Failed"}
                      </span>
                    </td>
                    <td className="capitalize text-slate-700">{row.channel}</td>
                    <td className="max-w-md truncate text-xs text-slate-500" title={row.detail ?? undefined}>
                      {row.detail}
                    </td>
                    <td className="text-right">
                      <Link href={`/library/${row.content_item_id}`} className="text-xs font-medium text-slate-700 hover:text-white hover:underline">
                        Open piece
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
    </div>
  );
}
