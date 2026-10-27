import type { SupabaseClient } from "@supabase/supabase-js";
import Link from "next/link";
import type { ReactNode } from "react";
import { Bars, Delta, Empty, Section, Tile } from "@/components/dashboard-parts";
import { StatusBadge } from "@/components/status-badge";
import { requireProfile, type Profile } from "@/lib/auth";
import { channelLabel } from "@/lib/channels";
import { ROLE_LABELS, can } from "@/lib/policy";
import { loadBenchmarks, loadPieces, type Benchmark } from "@/lib/report-data";
import { byCampaign, costPerConversion, fmt, groupOf, rates, reach, total, type Piece, type RateKey } from "@/lib/reports";

const DAY = 24 * 60 * 60 * 1000;
/** Server components render once per request, so reading the clock here is stable for the page. */
const requestTime = () => Date.now();
const shortDate = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "America/New_York" });
const dateTime = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
  timeZone: "America/New_York",
});
const monthName = new Intl.DateTimeFormat("en-US", { month: "short", timeZone: "UTC" });

// Campaign dates have no time, so they are shown as written rather than shifted into a time zone.
const calendarDate = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
const campaignDay = (value: string | null) => (value ? calendarDate.format(new Date(`${value.slice(0, 10)}T00:00:00Z`)) : "–");
const dateOnly = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const day = (value: string | null) => (value ? shortDate.format(new Date(value)) : "–");
/** "today", "1 day", "5 days": how long something has been waiting. */
function waited(since: string | null) {
  if (!since) return "";
  const days = Math.floor((requestTime() - new Date(since).getTime()) / DAY);
  return days <= 0 ? "today" : `${days} day${days === 1 ? "" : "s"}`;
}

type Person = { full_name: string | null; email: string } | null;
const who = (p: unknown) => (p as Person)?.full_name || (p as Person)?.email || "Someone";
const campaignName = (c: unknown) => (Array.isArray(c) ? c[0] : (c as { name: string } | null))?.name ?? null;

/**
 * One dashboard, by role. Advisors see where their own work stands: what is approved, what is
 * still waiting, and what came back. Managers, the board and the admin see approvals first, then
 * campaigns, emails and results across the team.
 */
export default async function DashboardPage() {
  const { supabase, profile } = await requireProfile();
  return can(profile, "content.viewAll") ? (
    <LeadershipDashboard supabase={supabase} profile={profile} />
  ) : (
    <AdvisorDashboard supabase={supabase} profile={profile} />
  );
}

type Props = { supabase: SupabaseClient; profile: Profile };

// Advisors -----------------------------------------------------------------------

async function AdvisorDashboard({ supabase, profile }: Props) {
  const now = requestTime();
  const [{ data: items }, { data: sites }, pieces, benchmarks] = await Promise.all([
    supabase
      .from("content_items")
      .select("id, title, channel, status, scheduled_for, submitted_at, approved_at, review_note, updated_at, campaign_id, campaigns(name)")
      .eq("user_id", profile.id)
      .neq("status", "posted")
      .order("updated_at", { ascending: false })
      .limit(300),
    supabase.from("sites").select("id, name, status, review_note, updated_at").eq("owner_id", profile.id).neq("status", "published"),
    loadPieces(supabase, { from: dateOnly(now - 30 * DAY), userId: profile.id }),
    loadBenchmarks(supabase),
  ]);

  const mine = items ?? [];
  const waiting = mine.filter((i) => i.status === "in_review").sort((a, b) => (a.submitted_at ?? "").localeCompare(b.submitted_at ?? ""));
  const sentBack = mine.filter((i) => i.status === "draft" && i.review_note);
  const drafts = mine.filter((i) => i.status === "draft" && !i.review_note);
  const approved = mine
    .filter((i) => i.status === "approved")
    .sort((a, b) => (a.scheduled_for ?? "9999").localeCompare(b.scheduled_for ?? "9999"));
  const sitesWaiting = (sites ?? []).filter((s) => s.status === "in_review");
  const sitesBack = (sites ?? []).filter((s) => s.status === "draft" && s.review_note);

  // Campaigns this person has work in, with where that work stands.
  const campaigns = new Map<string, { name: string; waiting: number; approved: number; posted: number }>();
  const tally = (id: string | null, name: string | null, key: "waiting" | "approved" | "posted") => {
    if (!id) return;
    const row = campaigns.get(id) ?? { name: name ?? "Campaign", waiting: 0, approved: 0, posted: 0 };
    row[key] += 1;
    campaigns.set(id, row);
  };
  waiting.forEach((i) => tally(i.campaign_id, campaignName(i.campaigns), "waiting"));
  approved.forEach((i) => tally(i.campaign_id, campaignName(i.campaigns), "approved"));
  pieces.forEach((p) => tally(p.campaign_id, p.campaign_name, "posted"));

  const firstName = profile.full_name?.split(" ")[0];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-brand">{firstName ? `${firstName}'s dashboard` : "Your dashboard"}</h1>
        <p className="mt-1 text-sm text-slate-600">Where your work stands: what is approved, what is still waiting, and how it did.</p>
      </div>

      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-5">
        <Tile label="Sent back to you" value={fmt.int(sentBack.length + sitesBack.length)} tone={sentBack.length + sitesBack.length ? "attention" : "plain"} note="Needs your changes" href="/approvals" />
        <Tile label="Waiting for approval" value={fmt.int(waiting.length + sitesWaiting.length)} note={waiting[0] ? `Oldest: ${waited(waiting[0].submitted_at)}` : "Nothing out for approval"} href="/approvals" />
        <Tile label="Approved" value={fmt.int(approved.length)} tone={approved.length ? "good" : "plain"} note={`${approved.filter((i) => i.scheduled_for).length} scheduled`} href="/calendar" />
        <Tile label="Posted (30 days)" value={fmt.int(pieces.length)} />
        <Tile label="Drafts" value={fmt.int(drafts.length)} note="Not sent for approval yet" href="/library?status=draft" />
      </dl>

      {(sentBack.length > 0 || sitesBack.length > 0) && (
        <Section title="Sent back to you">
          <ul className="space-y-2">
            {sitesBack.map((s) => (
              <ItemRow key={s.id} href={`/sites/${s.id}`} title={s.name} meta="Web page" note={s.review_note} />
            ))}
            {sentBack.map((i) => (
              <ItemRow
                key={i.id}
                href={`/library/${i.id}`}
                title={i.title}
                meta={[channelLabel(i.channel), campaignName(i.campaigns)].filter(Boolean).join(" · ")}
                note={i.review_note}
              />
            ))}
          </ul>
        </Section>
      )}

      <div className="grid gap-6 xl:grid-cols-2">
        <Section title="Waiting for approval">
          {waiting.length + sitesWaiting.length === 0 ? (
            <Empty>Nothing of yours is waiting for approval.</Empty>
          ) : (
            <ul className="space-y-2">
              {sitesWaiting.map((s) => (
                <ItemRow key={s.id} href={`/sites/${s.id}`} title={s.name} meta="Web page" right={<StatusBadge status="in_review" />} />
              ))}
              {waiting.map((i) => (
                <ItemRow
                  key={i.id}
                  href={`/library/${i.id}`}
                  title={i.title}
                  meta={[channelLabel(i.channel), campaignName(i.campaigns), `waiting ${waited(i.submitted_at)}`].filter(Boolean).join(" · ")}
                  right={<StatusBadge status="in_review" />}
                />
              ))}
            </ul>
          )}
        </Section>

        <Section title="Approved and going out" action={<Link href="/calendar" className="text-sm text-brand underline">Calendar</Link>}>
          {approved.length === 0 ? (
            <Empty>Nothing approved is waiting to go out.</Empty>
          ) : (
            <ul className="space-y-2">
              {approved.slice(0, 12).map((i) => (
                <ItemRow
                  key={i.id}
                  href={`/library/${i.id}`}
                  title={i.title}
                  meta={[
                    channelLabel(i.channel),
                    campaignName(i.campaigns),
                    i.scheduled_for ? `goes out ${dateTime.format(new Date(i.scheduled_for))}` : "approved, not scheduled yet",
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                  right={<StatusBadge status="approved" scheduledFor={i.scheduled_for} />}
                />
              ))}
            </ul>
          )}
        </Section>
      </div>

      <Section title="My campaigns">
        {campaigns.size === 0 ? (
          <Empty>None of your work is in a campaign yet.</Empty>
        ) : (
          <ul className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {[...campaigns.entries()].map(([id, c]) => (
              <li key={id}>
                <Link href={`/campaigns/${id}`} className="card block p-4 hover:shadow-md">
                  <span className="font-semibold text-slate-900">{c.name}</span>
                  <span className="mt-1 block text-sm text-slate-600">
                    {c.waiting} waiting · {c.approved} approved · {c.posted} posted in the last 30 days
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Section>

      <Results pieces={pieces} benchmarks={benchmarks} title="My results (last 30 days)" />
    </div>
  );
}

// Managers, the board and the admin ------------------------------------------------

async function LeadershipDashboard({ supabase, profile }: Props) {
  const now = requestTime();
  const isAdmin = can(profile, "users.manage");
  const count = (query: PromiseLike<{ count: number | null }>) => query.then((r) => r.count ?? 0);

  const [
    { data: waiting },
    { data: waitingSites },
    connectionRequests,
    approvedThisWeek,
    { data: campaigns },
    { data: openItems },
    pieces,
    benchmarks,
    admin,
  ] = await Promise.all([
    supabase
      .from("content_items")
      .select("id, title, channel, submitted_at, user_id, campaigns(name), profiles!content_items_user_id_fkey(full_name, email)")
      .eq("status", "in_review")
      .order("submitted_at", { ascending: true })
      .limit(50),
    supabase
      .from("sites")
      .select("id, name, updated_at, owner_id, profiles!sites_owner_id_fkey(full_name, email)")
      .eq("status", "in_review")
      .order("updated_at"),
    Promise.all(
      (["mcp_servers", "custom_apis", "integration_connections"] as const).map((table) =>
        count(supabase.from(table).select("id", { count: "exact", head: true }).eq("status", "pending")),
      ),
    ).then((counts) => counts.reduce((a, b) => a + b, 0)),
    count(
      supabase
        .from("content_items")
        .select("id", { count: "exact", head: true })
        .gte("approved_at", new Date(now - 7 * DAY).toISOString()),
    ),
    supabase.from("campaigns").select("id, name, status, start_date, end_date").neq("status", "done").order("start_date"),
    supabase.from("content_items").select("campaign_id, status").not("campaign_id", "is", null).neq("status", "posted").limit(5000),
    loadPieces(supabase, {}),
    loadBenchmarks(supabase),
    isAdmin
      ? Promise.all([
          count(supabase.from("invitations").select("email", { count: "exact", head: true }).is("accepted_at", null)),
          count(
            supabase
              .from("automation_runs")
              .select("id", { count: "exact", head: true })
              .eq("status", "failed")
              .gte("at", new Date(now - 7 * DAY).toISOString()),
          ),
        ])
      : Promise.resolve(null),
  ]);

  const queue = waiting ?? [];
  const sitesQueue = waitingSites ?? [];
  const waitingTotal = queue.length + sitesQueue.length + connectionRequests;
  const oldest = queue[0]?.submitted_at ?? null;

  // This 30 days against the 30 before, from what was posted.
  const inWindow = (p: Piece, from: number, to: number) => {
    const at = p.posted_at ? new Date(p.posted_at).getTime() : 0;
    return at >= from && at < to;
  };
  const current = pieces.filter((p) => inWindow(p, now - 30 * DAY, now + DAY));
  const previous = pieces.filter((p) => inWindow(p, now - 60 * DAY, now - 30 * DAY));
  const cur = total(current);
  const prev = total(previous);

  // Sign-ups and pieces posted per month, for the last six months.
  const months = Array.from({ length: 6 }, (_, i) => {
    const d = new Date();
    d.setUTCDate(1);
    d.setUTCMonth(d.getUTCMonth() - (5 - i));
    return d.toISOString().slice(0, 7);
  });
  const perMonth = (pick: (p: Piece) => number) =>
    months.map((m) => ({
      label: monthName.format(new Date(`${m}-01T00:00:00Z`)),
      value: pieces.filter((p) => p.posted_at?.startsWith(m)).reduce((sum, p) => sum + pick(p), 0),
    }));

  // Each open campaign: where its pieces stand, and its results so far.
  const results = new Map(byCampaign(pieces).map((c) => [c.id, c]));
  const stages = new Map<string, { draft: number; in_review: number; approved: number }>();
  for (const item of openItems ?? []) {
    const row = stages.get(item.campaign_id!) ?? { draft: 0, in_review: 0, approved: 0 };
    if (item.status in row) row[item.status as keyof typeof row] += 1;
    stages.set(item.campaign_id!, row);
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-brand">{ROLE_LABELS[profile.role]} dashboard</h1>
        <p className="mt-1 text-sm text-slate-600">What is waiting for approval, how each campaign is going, and what it has achieved.</p>
      </div>

      <Section title="Approvals" action={<Link href="/approvals" className="btn">Open approvals</Link>}>
        <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Tile label="Waiting for approval" value={fmt.int(waitingTotal)} tone={waitingTotal ? "attention" : "good"} href="/approvals" note={waitingTotal ? undefined : "All caught up"} />
          <Tile label="Longest wait" value={oldest ? waited(oldest) : "–"} note={oldest ? `Since ${day(oldest)}` : "Nothing waiting"} />
          <Tile label="Connection requests" value={fmt.int(connectionRequests)} href="/approvals" note="Apps and integrations" />
          <Tile label="Approved this week" value={fmt.int(approvedThisWeek)} />
        </dl>
        {queue.length + sitesQueue.length > 0 && (
          <ul className="space-y-2">
            {sitesQueue.slice(0, 4).map((s) => (
              <ItemRow
                key={s.id}
                href={`/sites/${s.id}`}
                title={s.name}
                meta={`Web page · ${who(s.profiles)} · waiting ${waited(s.updated_at)}`}
                right={<StatusBadge status="in_review" />}
              />
            ))}
            {queue.slice(0, 8).map((i) => (
              <ItemRow
                key={i.id}
                href={`/library/${i.id}`}
                title={i.title}
                meta={[channelLabel(i.channel), campaignName(i.campaigns), who(i.profiles), `waiting ${waited(i.submitted_at)}`]
                  .filter(Boolean)
                  .join(" · ")}
                right={<StatusBadge status="in_review" />}
              />
            ))}
            {queue.length > 8 && (
              <li className="text-sm text-slate-600">
                And {queue.length - 8} more on the <Link href="/approvals" className="text-brand underline">Approvals screen</Link>.
              </li>
            )}
          </ul>
        )}
      </Section>

      <Section title="Campaigns" action={<Link href="/campaigns" className="text-sm text-brand underline">All campaigns</Link>}>
        {(campaigns ?? []).length === 0 ? (
          <Empty>No campaigns are running or being planned.</Empty>
        ) : (
          <div className="card overflow-x-auto p-0">
            <table className="w-full min-w-[44rem] text-sm">
              <thead className="bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="px-4 py-2 font-medium">Campaign</th>
                  <th className="px-4 py-2 font-medium">Dates</th>
                  <th className="px-4 py-2 font-medium">In progress</th>
                  <th className="px-4 py-2 text-right font-medium">Posted</th>
                  <th className="px-4 py-2 text-right font-medium">Reach</th>
                  <th className="px-4 py-2 text-right font-medium">Sign-ups</th>
                  <th className="px-4 py-2 text-right font-medium">Spend</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {(campaigns ?? []).map((c) => {
                  const r = results.get(c.id);
                  const s = stages.get(c.id);
                  return (
                    <tr key={c.id}>
                      <td className="px-4 py-2">
                        <Link href={`/campaigns/${c.id}`} className="font-medium text-brand hover:underline">
                          {c.name}
                        </Link>
                        <span className="ml-2 text-xs text-slate-500">{c.status === "active" ? "Running" : "Planning"}</span>
                      </td>
                      <td className="px-4 py-2 text-slate-600">
                        {campaignDay(c.start_date)} – {campaignDay(c.end_date)}
                      </td>
                      <td className="px-4 py-2 text-slate-600">
                        {s ? `${s.in_review} waiting · ${s.approved} approved · ${s.draft} drafts` : "–"}
                      </td>
                      <td className="px-4 py-2 text-right">{fmt.int(r?.pieces ?? 0)}</td>
                      <td className="px-4 py-2 text-right">{fmt.int(r?.reach ?? 0)}</td>
                      <td className="px-4 py-2 text-right">{fmt.int(r?.total.conversions ?? 0)}</td>
                      <td className="px-4 py-2 text-right">{fmt.money(r ? r.total.spend : 0)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Section>

      <Section title="Results (last 30 days)" action={<Link href="/reports" className="text-sm text-brand underline">Full reports</Link>}>
        <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
          <Tile label="Pieces posted" value={fmt.int(current.length)} note={<Delta current={current.length} previous={previous.length} />} />
          <Tile label="People reached" value={fmt.int(reach(cur))} note={<Delta current={reach(cur)} previous={reach(prev)} />} />
          <Tile label="Clicks" value={fmt.int(cur.clicks)} note={<Delta current={cur.clicks} previous={prev.clicks} />} />
          <Tile label="Sign-ups" value={fmt.int(cur.conversions)} note={<Delta current={cur.conversions} previous={prev.conversions} />} />
          <Tile label="Spend" value={fmt.money(cur.spend)} note={<Delta current={cur.spend} previous={prev.spend} lowerIsBetter />} />
          <Tile label="Cost per sign-up" value={fmt.money(costPerConversion(cur))} />
        </dl>
        <div className="grid gap-4 lg:grid-cols-2">
          <Bars label="Sign-ups by month" data={perMonth((p) => p.metrics?.conversions ?? 0)} />
          <Bars label="Pieces posted by month" data={perMonth(() => 1)} />
        </div>
      </Section>

      <Emails pieces={current} benchmarks={benchmarks} />

      {admin && (
        <Section title="Hub">
          <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            <Tile label="Invitations not accepted" value={fmt.int(admin[0])} href="/users" />
            <Tile label="Failed automation runs (7 days)" value={fmt.int(admin[1])} tone={admin[1] ? "attention" : "plain"} href="/automations" />
            <Tile label="Activity" value="View" note="Who did what, and when" href="/activity" />
          </dl>
        </Section>
      )}
    </div>
  );
}

// Shared ----------------------------------------------------------------------------

const EMAIL_RATES: { key: RateKey; label: string; lowerIsBetter?: boolean }[] = [
  { key: "open_rate", label: "Open rate" },
  { key: "click_rate", label: "Click rate" },
  { key: "conversion_rate", label: "Sign-ups per click" },
  { key: "unsubscribe_rate", label: "Unsubscribe rate", lowerIsBetter: true },
];

/** Email results for the period, against the team's benchmarks, and the most recent sends. */
function Emails({ pieces, benchmarks, title = "Emails (last 30 days)" }: { pieces: Piece[]; benchmarks: Benchmark[]; title?: string }) {
  const emails = pieces.filter((p) => groupOf(p.channel) === "email");
  const sum = total(emails);
  const r = rates("email", sum);
  const bench = (key: RateKey) => benchmarks.find((b) => b.channel_group === "email" && b.metric === key)?.value;
  return (
    <Section title={title}>
      {emails.length === 0 ? (
        <Empty>No emails or newsletters went out in the last 30 days.</Empty>
      ) : (
        <>
          <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-5">
            <Tile label="Emails sent" value={fmt.int(emails.length)} note={`${fmt.int(sum.delivered)} delivered`} />
            {EMAIL_RATES.map(({ key, label, lowerIsBetter }) => {
              const value = r[key];
              const b = bench(key);
              const better = value !== null && value !== undefined && b !== undefined ? (lowerIsBetter ? value <= b : value >= b) : null;
              return (
                <Tile
                  key={key}
                  label={label}
                  value={fmt.pct(value)}
                  note={
                    b === undefined ? undefined : (
                      <span className={better === null ? "" : better ? "text-emerald-700" : "text-red-700"}>Benchmark {fmt.pct(b)}</span>
                    )
                  }
                />
              );
            })}
          </dl>
          <ul className="space-y-2">
            {emails.slice(0, 6).map((p) => {
              const pr = p.metrics ? rates("email", p.metrics) : null;
              return (
                <ItemRow
                  key={p.id}
                  href={`/library/${p.id}`}
                  title={p.title}
                  meta={[day(p.posted_at), p.campaign_name, p.author].filter(Boolean).join(" · ")}
                  right={
                    <span className="text-xs text-slate-600">
                      {pr ? `${fmt.pct(pr.open_rate)} opened · ${fmt.pct(pr.click_rate)} clicked` : "No results yet"}
                    </span>
                  }
                />
              );
            })}
          </ul>
        </>
      )}
    </Section>
  );
}

/** An advisor's own results: totals, then emails against benchmarks. */
function Results({ pieces, benchmarks, title }: { pieces: Piece[]; benchmarks: Benchmark[]; title: string }) {
  const sum = total(pieces);
  return (
    <>
      <Section title={title}>
        {pieces.length === 0 ? (
          <Empty>Nothing of yours was posted in the last 30 days.</Empty>
        ) : (
          <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Tile label="People reached" value={fmt.int(reach(sum))} />
            <Tile label="Clicks" value={fmt.int(sum.clicks)} />
            <Tile label="Sign-ups" value={fmt.int(sum.conversions)} />
            <Tile label="With results recorded" value={`${pieces.filter((p) => p.metrics).length} of ${pieces.length}`} href="/reports" />
          </dl>
        )}
      </Section>
      {pieces.length > 0 && <Emails pieces={pieces} benchmarks={benchmarks} title="My emails (last 30 days)" />}
    </>
  );
}

function ItemRow({
  href,
  title,
  meta,
  note,
  right,
}: {
  href: string;
  title: string;
  meta?: string;
  note?: string | null;
  right?: ReactNode;
}) {
  return (
    <li>
      <Link href={href} className="card flex items-center gap-3 p-3 transition-shadow hover:shadow-md">
        <span className="min-w-0 flex-1">
          <span className="block truncate font-medium text-slate-900">{title}</span>
          {meta && <span className="block truncate text-xs text-slate-500">{meta}</span>}
          {note && <span className="mt-1 block rounded bg-amber-50 px-2 py-1 text-sm text-amber-900">Approver: {note}</span>}
        </span>
        {right && <span className="shrink-0">{right}</span>}
      </Link>
    </li>
  );
}
