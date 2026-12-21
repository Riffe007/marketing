import Link from "next/link";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { PageHeader } from "@/components/charts/figures";
import { Notice } from "@/components/notice";
import { requireProfile } from "@/lib/auth";
import { channelLabel } from "@/lib/channels";
import { observancesFor } from "@/lib/observances";
import { can } from "@/lib/policy";
import { publishNow } from "../campaign-actions";

const TZ = "America/New_York";
const dayKey = new Intl.DateTimeFormat("en-CA", { timeZone: TZ }); // YYYY-MM-DD
const time = new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", timeZone: TZ });
const monthName = new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric", timeZone: "UTC" });

const DOT: Record<string, string> = {
  draft: "bg-slate-400",
  in_review: "bg-amber-500",
  approved: "bg-emerald-500",
  posted: "bg-blue-500",
};

export default async function CalendarPage({ searchParams }: PageProps<"/calendar">) {
  const { supabase, profile } = await requireProfile();
  const { m, ok, error } = await searchParams;

  const today = dayKey.format(new Date());
  const [year, month] = (typeof m === "string" && /^\d{4}-\d{2}$/.test(m) ? m : today.slice(0, 7)).split("-").map(Number);
  const first = new Date(Date.UTC(year, month - 1, 1));
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const shift = (delta: number) => {
    const d = new Date(Date.UTC(year, month - 1 + delta, 1));
    return `/calendar?m=${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
  };

  // A day either side covers items that fall in this month only once converted to Eastern time.
  const { data: items } = await supabase
    .from("content_items")
    .select("id, channel, title, status, scheduled_for")
    .gte("scheduled_for", new Date(first.getTime() - 86400000).toISOString())
    .lt("scheduled_for", new Date(Date.UTC(year, month, 2)).toISOString())
    .order("scheduled_for");

  const byDay = new Map<string, NonNullable<typeof items>>();
  for (const item of items ?? []) {
    const key = dayKey.format(new Date(item.scheduled_for));
    byDay.set(key, [...(byDay.get(key) ?? []), item]);
  }
  const observances = new Map(observancesFor(year).map((o) => [o.date, o]));

  const cells: (number | null)[] = [
    ...Array.from({ length: first.getUTCDay() }, () => null),
    ...Array.from({ length: daysInMonth }, (_, i) => i + 1),
  ];
  const monthPrefix = `${year}-${String(month).padStart(2, "0")}-`;
  const monthCount = [...byDay.entries()].reduce((n, [k, list]) => (k.startsWith(monthPrefix) ? n + list.length : n), 0);
  const key = (d: number) => `${year}-${String(month).padStart(2, "0")}-${String(d).padStart(2, "0")}`;

  return (
    <div className="space-y-4">
      <PageHeader
        title={monthName.format(first)}
        description={`${monthCount} ${monthCount === 1 ? "piece" : "pieces"} scheduled this month. Click a piece to open it.`}
        actions={
          <>
            <div className="flex overflow-hidden rounded-lg border border-slate-200">
              <Link className="btn-ghost rounded-none" href={shift(-1)}>
                <ChevronLeft className="size-4" aria-hidden />
                Previous
              </Link>
              <Link className="btn-ghost rounded-none border-x border-slate-200" href="/calendar">
                Today
              </Link>
              <Link className="btn-ghost rounded-none" href={shift(1)}>
                Next
                <ChevronRight className="size-4" aria-hidden />
              </Link>
            </div>
            {can(profile, "content.approve") && (
              <form action={publishNow}>
                <button className="btn">Send what is due now</button>
              </form>
            )}
          </>
        }
      />
      <Notice ok={ok} error={error} />

      <p className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-600">
        {[
          ["draft", "Draft"],
          ["in_review", "Awaiting approval"],
          ["approved", "Approved, will go out"],
          ["posted", "Posted"],
        ].map(([status, label]) => (
          <span key={status} className="flex items-center gap-1.5">
            <span className={`size-2 rounded-full ${DOT[status]}`} aria-hidden />
            {label}
          </span>
        ))}
        <span className="flex items-center gap-1.5">
          <span className="size-2 rounded-full bg-accent" aria-hidden />
          Observance
        </span>
        <span>Times are US Eastern.</span>
      </p>

      <div className="panel overflow-hidden">
        <div className="hidden grid-cols-7 border-b border-slate-200 bg-slate-50 text-center md:grid">
          {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((d) => (
            <div key={d} className="eyebrow py-2">
              {d}
            </div>
          ))}
        </div>
        {/* A week grid on wide screens; a list of the days that have something on a phone. */}
        <ol className="grid grid-cols-1 md:grid-cols-7">
          {cells.map((d, index) => {
            if (d === null) return <li key={`pad-${index}`} className="hidden border-b border-r border-slate-200 bg-black/10 md:block" />;
            const k = key(d);
            const dayItems = byDay.get(k) ?? [];
            const observance = observances.get(k);
            const isEmpty = !dayItems.length && !observance;
            return (
              <li
                key={k}
                className={`min-h-0 border-b border-r border-slate-200 p-2 md:min-h-28 ${isEmpty ? "hidden md:block" : ""} ${k === today ? "bg-slate-50" : ""}`}
              >
                <p
                  className={`mb-1 inline-flex size-6 items-center justify-center rounded-full text-xs font-semibold tabular-nums ${
                    k === today ? "bg-white text-[#04235c]" : "text-slate-600"
                  }`}
                >
                  {d}
                </p>
                {observance && (
                  <p className="mb-1 rounded bg-accent/30 px-1.5 py-0.5 text-xs font-medium text-amber-900" title={observance.note}>
                    {observance.name}
                  </p>
                )}
                <ul className="space-y-1">
                  {dayItems.map((item) => (
                    <li key={item.id}>
                      <Link
                        href={`/library/${item.id}`}
                        className="flex items-start gap-1.5 rounded-md border border-transparent px-1 py-0.5 text-xs text-slate-800 hover:border-slate-200 hover:bg-slate-100"
                      >
                        <span className={`mt-1 size-2 shrink-0 rounded-full ${DOT[item.status]}`} aria-hidden />
                        <span className="min-w-0">
                          <span className="block truncate font-medium">{item.title}</span>
                          <span className="tabular-nums text-slate-500">
                            {time.format(new Date(item.scheduled_for))} · {channelLabel(item.channel)}
                          </span>
                        </span>
                      </Link>
                    </li>
                  ))}
                </ul>
              </li>
            );
          })}
        </ol>
      </div>
    </div>
  );
}
