import Link from "next/link";
import { notFound } from "next/navigation";
import { requireProfile } from "@/lib/auth";
import { can } from "@/lib/policy";

const when = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
  timeZone: "America/New_York",
});
const int = (n: number) => Math.round(n).toLocaleString("en-US");

const daysAgo = (days: number) => new Date(Date.now() - days * 86400000).toISOString();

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

  const [{ data: log }, { data: usage }, { data: publishing }] = await Promise.all([
    events,
    supabase
      .from("ai_usage")
      .select("feature, model, input_chars, output_chars, input_tokens, output_tokens, units, profiles(full_name, email)")
      .gte("at", since)
      .limit(5000),
    supabase.from("publish_log").select("id, at, channel, ok, detail, content_item_id").order("at", { ascending: false }).limit(20),
  ]);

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
    <section className="card min-w-0">
      <h2 className="font-semibold text-brand">{title}</h2>
      {rows.length === 0 ? (
        <p className="mt-3 text-sm text-slate-500">No AI use in the last 30 days.</p>
      ) : (
        <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-96 text-left text-sm">
            <thead className="text-xs uppercase tracking-wide text-slate-500">
              <tr>
                <th className="py-1 pr-3 font-medium">{first}</th>
                {["Requests", "Words processed (approx.)", "Images", "Video seconds"].map((h) => (
                  <th key={h} className="py-1 pl-3 text-right font-medium">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map(([name, r]) => (
                <tr key={name}>
                  <td className="py-2 pr-3 font-medium capitalize text-slate-900">{name.replace(/-/g, " ")}</td>
                  <td className="py-2 pl-3 text-right">{int(r.calls)}</td>
                  <td className="py-2 pl-3 text-right">{int(r.tokens * 0.75)}</td>
                  <td className="py-2 pl-3 text-right">{int(r.images)}</td>
                  <td className="py-2 pl-3 text-right">{int(r.videoSeconds)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );

  return (
    <div className="min-w-0 space-y-4">
      <div>
        <h1 className="text-2xl font-semibold text-brand">Activity</h1>
        <p className="mt-1 max-w-3xl text-sm text-slate-600">
          A permanent record of what has been done in the hub, how much the AI is being used, and what the scheduler
          has sent. Entries cannot be edited or removed.
        </p>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        {usageTable("AI use by person, last 30 days", tally((u) => nameOf(u.profiles)), "Person")}
        {usageTable("AI use by feature, last 30 days", tally((u) => u.feature), "Feature")}
      </div>
      <p className="text-xs text-slate-500">
        Word counts are estimates from the length of what was sent and received, unless the AI provider reported exact
        figures. Use your provider&apos;s billing page for actual cost.
      </p>

      <section className="card min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="mr-auto font-semibold text-brand">What happened</h2>
          {AREAS.map(([prefix, label]) => (
            <Link
              key={label}
              href={prefix ? `/activity?area=${encodeURIComponent(prefix)}` : "/activity"}
              className={`rounded-full px-3 py-1 text-xs font-medium ${
                area === prefix ? "bg-white text-[#14263f]" : "border border-slate-200 bg-surface text-slate-600 hover:bg-slate-100"
              }`}
            >
              {label}
            </Link>
          ))}
        </div>
        {!log?.length ? (
          <p className="mt-3 text-sm text-slate-500">Nothing recorded yet.</p>
        ) : (
          <ul className="mt-3 divide-y divide-slate-100 text-sm">
            {log.map((event) => (
              <li key={event.id} className="py-2">
                <details>
                  <summary className="flex cursor-pointer flex-wrap items-baseline gap-x-3 gap-y-0.5">
                    <span className="w-36 shrink-0 text-xs text-slate-500">{when.format(new Date(event.at))}</span>
                    <span className="font-medium text-slate-900">{describe(event.type)}</span>
                    {event.ok === false && <span className="rounded bg-red-100 px-1.5 text-xs text-red-800">failed</span>}
                    <span className="ml-auto text-xs text-slate-500">{nameOf(event.profiles)}</span>
                  </summary>
                  <pre className="mt-2 max-h-64 overflow-auto whitespace-pre-wrap break-words rounded-md bg-black/30 p-3 text-xs text-slate-700">
                    {JSON.stringify(event.detail, null, 2)}
                  </pre>
                </details>
              </li>
            ))}
          </ul>
        )}
        <p className="mt-2 text-xs text-slate-500">Showing the latest 100. Times are US Eastern.</p>
      </section>

      <section className="card min-w-0">
        <h2 className="font-semibold text-brand">Scheduler sends</h2>
        {!publishing?.length ? (
          <p className="mt-3 text-sm text-slate-500">The scheduler has not sent anything yet.</p>
        ) : (
          <ul className="mt-3 divide-y divide-slate-100 text-sm">
            {publishing.map((row) => (
              <li key={row.id} className="flex flex-wrap items-baseline gap-x-3 py-2">
                <span className="w-36 shrink-0 text-xs text-slate-500">{when.format(new Date(row.at))}</span>
                <span className={row.ok ? "text-emerald-700" : "text-red-700"}>{row.ok ? "Sent" : "Failed"}</span>
                <span className="capitalize text-slate-700">{row.channel}</span>
                <Link href={`/library/${row.content_item_id}`} className="underline">
                  Open piece
                </Link>
                <span className="text-xs text-slate-500">{row.detail}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
