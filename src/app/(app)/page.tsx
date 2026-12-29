import { loadReminders } from "@/lib/reminders";
import { createAdminClient } from "@/lib/supabase/admin";
import Link from "next/link";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  AlertOctagon,
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  CircleSlash,
  Image as ImageIcon,
  Lightbulb,
  Megaphone,
  MessageSquareText,
  PenLine,
  Plus,
  TrendingDown,
  TrendingUp,
  Telescope,
  type LucideIcon,
} from "lucide-react";
import { SegmentedBar } from "@/components/charts/bars";
import { DeltaBadge, HealthPill, Meter, PageHeader, Panel, StatTile } from "@/components/charts/figures";
import { GROUP_SLOT, PIPELINE_STAGES, formatValue } from "@/components/charts/format";
import { TrendChart } from "@/components/charts/trend-chart";
import { StatusBadge } from "@/components/status-badge";
import { requireProfile, type Profile } from "@/lib/auth";
import { channelLabel } from "@/lib/channels";
import { findInsights, type Finding } from "@/lib/insights";
import { listModels, listProvidersWithStatus } from "@/lib/models";
import { TARGET_LABELS, buckets, loadCampaignBoard, loadOperations, seriesOver, type Check } from "@/lib/monitoring";
import { can } from "@/lib/policy";
import { loadBenchmarks, loadPieces } from "@/lib/report-data";
import { costPerConversion, groupOf, reach, topPieces, total, type Metrics, type Piece } from "@/lib/reports";

const DAY = 24 * 60 * 60 * 1000;
/** Server components render once per request, so reading the clock here is stable for the page. */
const requestTime = () => Date.now();
const JOBS: { href: string; label: string; hint: string; icon: LucideIcon }[] = [
  { href: "/create", label: "Write a post or email", hint: "Say what it is about and get drafts", icon: PenLine },
  { href: "/images", label: "Make a picture", hint: "Describe it in your own words", icon: ImageIcon },
  { href: "/campaigns#new", label: "Plan a campaign", hint: "Several pieces around one goal", icon: Megaphone },
  { href: "/chat", label: "Ask the assistant", hint: "Questions, ideas or help", icon: MessageSquareText },
];
const dateOnly = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const RANGES = [7, 30, 90] as const;
const MEASURES = {
  reach: { label: "People reached", value: (m: Metrics) => reach(m) },
  engagements: { label: "Engagements", value: (m: Metrics) => m.engagements },
  clicks: { label: "Clicks", value: (m: Metrics) => m.clicks },
  conversions: { label: "Sign-ups", value: (m: Metrics) => m.conversions },
} as const;
type Measure = keyof typeof MEASURES;

const when = new Intl.DateTimeFormat("en-US", {
  weekday: "short",
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
  timeZone: "America/New_York",
});
const campaignDay = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
const dayOf = (value: string | null) => (value ? campaignDay.format(new Date(`${value.slice(0, 10)}T00:00:00Z`)) : "–");
const hourIn = new Intl.DateTimeFormat("en-US", { hour: "numeric", hour12: false, timeZone: "America/New_York" });

/**
 * Home: shortcuts to common jobs, how SAVI's marketing is doing, what needs attention, and whether the
 * hub itself is working. Leaders (approvers) see the whole team; advisors see their own work.
 */
export default async function CommandCenter({ searchParams }: PageProps<"/">) {
  const { supabase, profile } = await requireProfile();
  const params = await searchParams;
  const days = RANGES.find((r) => String(r) === params.days) ?? 30;
  const measure: Measure = (Object.keys(MEASURES) as Measure[]).find((m) => m === params.measure) ?? "reach";
  const leader = can(profile, "content.viewAll");
  const now = requestTime();
  const mineOnly = leader ? undefined : profile.id;
  const admin = createAdminClient();

  const [current, previous, benchmarks, campaigns, checks, upcoming, setup, reminders] = await Promise.all([
    loadPieces(supabase, { from: dateOnly(now - days * DAY), userId: mineOnly }),
    loadPieces(supabase, { from: dateOnly(now - 2 * days * DAY), to: dateOnly(now - (days + 1) * DAY), userId: mineOnly }),
    loadBenchmarks(supabase),
    loadCampaignBoard(supabase, now, mineOnly),
    leader ? loadOperations(supabase, now) : Promise.resolve(null),
    loadUpcoming(supabase, now, mineOnly),
    loadSetup(supabase, profile),
    can(profile, "integrations.manage") && admin ? loadReminders(admin, now) : [],
  ]);

  const cur = total(current);
  const prev = total(previous);
  const b = buckets(now - days * DAY, now);
  const spark = (fn: (m: Metrics) => number) => seriesOver(current, b, fn);
  const period = `previous ${days} days`;
  const findings = findInsights({ current, previous, benchmarks, campaigns, days, now }).slice(0, 4);
  const active = campaigns.filter((c) => c.health !== "done");
  // Until something has been measured, rows of zeros only get in the way.
  const measured = [...current, ...previous].some((p) => p.metrics);
  const firstName = profile.full_name?.split(" ")[0];
  const hour = Number(hourIn.format(new Date(now)));
  const greeting = hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";

  const link = (next: Record<string, string>) => {
    const q = new URLSearchParams({ days: String(days), measure, ...next });
    return `/?${q.toString()}`;
  };

  return (
    <div className="mx-auto max-w-[1600px] space-y-5">
      <PageHeader
        title={firstName ? `${greeting}, ${firstName}` : greeting}
        description="What would you like to do?"
        actions={
          measured && (
            <nav aria-label="Period" className="flex rounded-lg border border-line bg-[#040a18]/60 p-0.5">
              {RANGES.map((r) => (
                <Link
                  key={r}
                  href={link({ days: String(r) })}
                  aria-current={r === days ? "page" : undefined}
                  className={`rounded-md px-2.5 py-1 text-xs font-medium ${r === days ? "bg-[#1f7fd1]/25 text-white" : "text-slate-500 hover:text-slate-800"}`}
                >
                  {r} days
                </Link>
              ))}
            </nav>
          )
        }
      />

      <nav aria-label="Common jobs" className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        {JOBS.map(({ href, label, hint, icon: Icon }) => (
          <Link key={href} href={href} className="panel flex flex-col gap-1 p-4 hover:border-[#1f7fd1]/60">
            <Icon className="mb-1 size-5 text-[#5aa9f0]" aria-hidden />
            <span className="font-medium text-white">{label}</span>
            <span className="text-xs text-slate-500">{hint}</span>
          </Link>
        ))}
      </nav>

      {setup.some((s) => !s.done) && <SetupBanner steps={setup} />}
      {reminders.map((r) => (
        <p key={r.id} className="rounded-md border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          {r.text}{" "}
          <Link className="underline" href={`/integrations?open=${r.id}#${r.id}`}>
            Open its card
          </Link>
        </p>
      ))}

      {!measured && (
        <p className="text-sm text-slate-500">Results appear here once posts have gone out and their numbers are in.</p>
      )}
      {measured && <section aria-label="Key results" className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <StatTile label="People reached" value={reach(cur)} trend={spark(reach)} delta={<DeltaBadge current={reach(cur)} previous={reach(prev)} period={period} />} />
        <StatTile label="Engagements" value={cur.engagements} trend={spark((m) => m.engagements)} delta={<DeltaBadge current={cur.engagements} previous={prev.engagements} period={period} />} />
        <StatTile label="Clicks" value={cur.clicks} trend={spark((m) => m.clicks)} delta={<DeltaBadge current={cur.clicks} previous={prev.clicks} period={period} />} />
        <StatTile label="Sign-ups" value={cur.conversions} trend={spark((m) => m.conversions)} delta={<DeltaBadge current={cur.conversions} previous={prev.conversions} period={period} />} />
        <StatTile label="Spend" value={cur.spend} format="money" delta={<DeltaBadge current={cur.spend} previous={prev.spend} lowerIsBetter period={period} />} />
        <StatTile
          label="Cost per sign-up"
          value={costPerConversion(cur)}
          format="money"
          note={`${current.length} posted · ${current.filter((p) => p.metrics).length} measured`}
          href="/reports"
        />
      </section>}

      <div className={`grid gap-5 ${measured ? "xl:grid-cols-3" : ""}`}>
        {measured && <Panel
          className="xl:col-span-2"
          title="Results over time"
          action={
            <nav aria-label="Measure" className="flex flex-wrap gap-1">
              {(Object.keys(MEASURES) as Measure[]).map((m) => (
                <Link
                  key={m}
                  href={link({ measure: m })}
                  aria-current={m === measure ? "true" : undefined}
                  className={`rounded-md px-2 py-0.5 text-xs ${m === measure ? "bg-slate-100 text-white" : "text-slate-500 hover:text-slate-800"}`}
                >
                  {MEASURES[m].label}
                </Link>
              ))}
            </nav>
          }
        >
          <TrendChart
            title={`${MEASURES[measure].label} by ${days > 14 ? "week" : "day"}, email and social`}
            labels={b.labels}
            series={[
              { name: "Social", slot: GROUP_SLOT.social, values: seriesOver(current.filter((p) => groupOf(p.channel) === "social"), b, MEASURES[measure].value) },
              { name: "Email", slot: GROUP_SLOT.email, values: seriesOver(current.filter((p) => groupOf(p.channel) === "email"), b, MEASURES[measure].value) },
            ]}
            height={240}
          />
        </Panel>}

        {checks ? <SystemStatus checks={checks} /> : <YourPipeline campaigns={campaigns} />}
      </div>

      <Panel
        title={`Campaigns${active.length ? ` · ${active.length} active or upcoming` : ""}`}
        action={
          <Link href="/campaigns" className="flex items-center gap-1 text-xs text-slate-500 hover:text-slate-800">
            All campaigns <ArrowRight className="size-3.5" aria-hidden />
          </Link>
        }
        flush
      >
        {active.length ? (
          <div className="overflow-x-auto">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Campaign</th>
                  <th>Health</th>
                  <th className="min-w-40">Pipeline</th>
                  <th className="min-w-32">Timeline</th>
                  <th className="min-w-40">Target</th>
                  <th className="num">Reached</th>
                  <th className="num">Sign-ups</th>
                </tr>
              </thead>
              <tbody>
                {active.slice(0, 8).map((c) => (
                  <tr key={c.id}>
                    <td className="max-w-64">
                      <Link href={`/campaigns/${c.id}`} className="block truncate font-medium text-white hover:underline">
                        {c.name}
                      </Link>
                      <span className="text-xs text-slate-500">
                        {dayOf(c.start_date)} – {dayOf(c.end_date)}
                      </span>
                    </td>
                    <td>
                      <HealthPill health={c.health} title={c.issues.map((i) => i.text).join("\n") || undefined} />
                      {c.issues[0] && <p className="mt-1 max-w-56 truncate text-xs text-slate-500">{c.issues[0].text}</p>}
                    </td>
                    <td>
                      <SegmentedBar
                        compact
                        label={`${c.name} pipeline`}
                        segments={PIPELINE_STAGES.map((s) => ({ label: s.label, value: c.pipeline[s.key], color: s.color }))}
                      />
                      <p className="mt-1 text-xs text-slate-500">
                        {c.pipeline.posted} of {c.pipeline.draft + c.pipeline.in_review + c.pipeline.approved + c.pipeline.posted} posted
                      </p>
                    </td>
                    <td>
                      {c.elapsed === null ? (
                        <span className="text-xs text-slate-500">No dates</span>
                      ) : (
                        <>
                          <Meter value={Math.round(c.elapsed * 100)} target={100} label={`${c.name} time elapsed`} />
                          <p className="mt-1 text-xs text-slate-500">{Math.round(c.elapsed * 100)}% of time gone</p>
                        </>
                      )}
                    </td>
                    <td>
                      {c.target ? (
                        <>
                          <Meter value={c.target.actual} target={c.target.value} label={`${c.name} target progress`} />
                          <p className="mt-1 text-xs text-slate-500">
                            <span className="tabular-nums text-slate-800">{formatValue(c.target.actual)}</span> / {formatValue(c.target.value)}{" "}
                            {TARGET_LABELS[c.target.metric].toLowerCase()}
                          </p>
                        </>
                      ) : (
                        <Link href={`/campaigns/${c.id}`} className="text-xs text-slate-500 hover:text-slate-800">
                          Set a target
                        </Link>
                      )}
                    </td>
                    <td className="num">{formatValue(reach(c.results))}</td>
                    <td className="num">{formatValue(c.results.conversions)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="flex flex-col items-center gap-3 px-6 py-10 text-center">
            <p className="text-sm text-slate-500">No campaigns are running or coming up.</p>
            <Link href="/campaigns#new" className="btn-secondary">
              <Plus className="size-4" aria-hidden />
              Plan a campaign
            </Link>
          </div>
        )}
      </Panel>

      <div className="grid gap-5 lg:grid-cols-2 xl:grid-cols-3">
        <Panel
          title="Insights"
          action={
            <Link href={`/insights?days=${days}`} className="flex items-center gap-1 text-xs text-slate-500 hover:text-slate-800">
              Open Insights <ArrowRight className="size-3.5" aria-hidden />
            </Link>
          }
        >
          <FindingList findings={findings} />
        </Panel>

        <Panel title="Coming up in the next 7 days">
          {upcoming.length ? (
            <ul className="divide-y divide-slate-200">
              {upcoming.map((item) => (
                <li key={item.id} className="flex items-start gap-3 py-2.5 first:pt-0 last:pb-0">
                  <div className="min-w-0 flex-1">
                    <Link href={`/library/${item.id}`} className="block truncate text-sm font-medium text-slate-900 hover:underline">
                      {item.title}
                    </Link>
                    <p className="text-xs text-slate-500">
                      {channelLabel(item.channel)} · {when.format(new Date(item.scheduled_for))} ET
                    </p>
                  </div>
                  <StatusBadge status={item.status} scheduledFor={item.scheduled_for} />
                </li>
              ))}
            </ul>
          ) : (
            <p className="py-6 text-center text-sm text-slate-500">Nothing is scheduled for the next week.</p>
          )}
        </Panel>

        <Panel title="Best performing pieces" className="lg:col-span-2 xl:col-span-1" flush>
          <TopPieces pieces={current} />
        </Panel>
      </div>
    </div>
  );
}

// Panels ---------------------------------------------------------------------------------------

const CHECK_STYLE: Record<Check["state"], { icon: LucideIcon; word: string; cls: string }> = {
  good: { icon: CheckCircle2, word: "Healthy", cls: "text-emerald-700" },
  warning: { icon: AlertTriangle, word: "Check", cls: "text-amber-900" },
  critical: { icon: AlertOctagon, word: "Problem", cls: "text-red-700" },
  off: { icon: CircleSlash, word: "Off", cls: "text-slate-500" },
};

function SystemStatus({ checks }: { checks: Check[] }) {
  const worst = checks.some((c) => c.state === "critical") ? "critical" : checks.some((c) => c.state === "warning") ? "warning" : "good";
  const headline = { critical: "Something needs fixing", warning: "Mostly healthy", good: "Everything is running" }[worst];
  const Head = CHECK_STYLE[worst];
  return (
    <Panel
      title="Hub status"
      action={
        <span className={`flex items-center gap-1 text-xs font-medium ${Head.cls}`}>
          <Head.icon className="size-3.5" aria-hidden />
          {headline}
        </span>
      }
    >
      <ul className="divide-y divide-slate-200">
        {checks.map((check) => {
          const s = CHECK_STYLE[check.state];
          const body = (
            <>
              <s.icon className={`mt-0.5 size-4 shrink-0 ${s.cls}`} aria-hidden />
              <div className="min-w-0 flex-1">
                <p className="flex items-center gap-2 text-sm font-medium text-slate-900">
                  {check.name}
                  <span className={`text-[0.6875rem] font-semibold uppercase tracking-wide ${s.cls}`}>{s.word}</span>
                </p>
                <p className="text-xs text-slate-500">{check.detail}</p>
              </div>
            </>
          );
          return (
            <li key={check.name} className="py-2.5 first:pt-0 last:pb-0">
              {check.href ? (
                <Link href={check.href} className="-mx-2 flex gap-3 rounded-md px-2 py-1 hover:bg-slate-50">
                  {body}
                </Link>
              ) : (
                <div className="flex gap-3 py-1">{body}</div>
              )}
            </li>
          );
        })}
      </ul>
    </Panel>
  );
}

function YourPipeline({ campaigns }: { campaigns: Awaited<ReturnType<typeof loadCampaignBoard>> }) {
  const sum = { draft: 0, in_review: 0, approved: 0, posted: 0 };
  for (const c of campaigns) for (const k of Object.keys(sum) as (keyof typeof sum)[]) sum[k] += c.pipeline[k];
  const needing = campaigns.filter((c) => c.health === "at_risk" || c.health === "attention");
  return (
    <Panel title="Your campaign pipeline">
      <SegmentedBar label="Your pieces by stage" segments={PIPELINE_STAGES.map((s) => ({ label: s.label, value: sum[s.key], color: s.color }))} />
      <div className="mt-5 space-y-2">
        <p className="eyebrow">Needs your attention</p>
        {needing.length ? (
          <ul className="space-y-2">
            {needing.slice(0, 4).map((c) => (
              <li key={c.id}>
                <Link href={`/campaigns/${c.id}`} className="flex items-start gap-2 rounded-md p-1.5 hover:bg-slate-50">
                  <HealthPill health={c.health} />
                  <span className="min-w-0 text-sm">
                    <span className="block truncate font-medium text-slate-900">{c.name}</span>
                    <span className="block text-xs text-slate-500">{c.issues[0]?.text}</span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-slate-500">Nothing needs attention right now.</p>
        )}
      </div>
    </Panel>
  );
}

const FINDING_STYLE: Record<Finding["kind"], { icon: LucideIcon; word: string; cls: string }> = {
  win: { icon: TrendingUp, word: "Win", cls: "text-emerald-700 bg-emerald-50" },
  risk: { icon: TrendingDown, word: "Risk", cls: "text-red-700 bg-red-50" },
  gap: { icon: Telescope, word: "Blind spot", cls: "text-amber-900 bg-amber-50" },
  info: { icon: Lightbulb, word: "Note", cls: "text-slate-600 bg-slate-50" },
};

function FindingList({ findings }: { findings: Finding[] }) {
  return (
    <ul className="space-y-3">
      {findings.map((f) => {
        const s = FINDING_STYLE[f.kind];
        const content = (
          <>
            <span className={`mt-0.5 inline-flex shrink-0 self-start items-center gap-1 rounded px-1.5 py-0.5 text-[0.6875rem] font-semibold ${s.cls}`}>
              <s.icon className="size-3" aria-hidden />
              {s.word}
            </span>
            <span className="min-w-0">
              <span className="block text-sm font-medium text-slate-900">{f.title}</span>
              <span className="block text-xs leading-relaxed text-slate-500">{f.detail}</span>
            </span>
          </>
        );
        return (
          <li key={f.id}>
            {f.href ? (
              <Link href={f.href} className="-mx-1.5 flex gap-2.5 rounded-md p-1.5 hover:bg-slate-50">
                {content}
              </Link>
            ) : (
              <div className="flex gap-2.5 p-0">{content}</div>
            )}
          </li>
        );
      })}
    </ul>
  );
}

function TopPieces({ pieces }: { pieces: Piece[] }) {
  const best = topPieces(pieces, 5);
  if (!best.length) {
    return <p className="py-6 text-center text-sm text-slate-500">Pieces appear here once their results are recorded.</p>;
  }
  return (
    <table className="data-table">
      <thead>
        <tr>
          <th>Piece</th>
          <th className="num">Reached</th>
          <th className="num">Sign-ups</th>
        </tr>
      </thead>
      <tbody>
        {best.map(({ piece }) => (
          <tr key={piece.id}>
            <td className="max-w-48">
              <Link href={`/library/${piece.id}`} className="block truncate text-slate-900 hover:underline">
                {piece.title}
              </Link>
              <span className="text-xs text-slate-500">{channelLabel(piece.channel)}</span>
            </td>
            <td className="num">{formatValue(reach(piece.metrics!))}</td>
            <td className="num">{formatValue(piece.metrics!.conversions)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

type SetupStep = { done: boolean; label: string; href: string };

function SetupBanner({ steps }: { steps: SetupStep[] }) {
  return (
    <section aria-label="Getting started" className="panel flex flex-wrap items-center gap-x-6 gap-y-3 border-[#1f7fd1]/40 px-5 py-4">
      <p className="font-display text-sm font-semibold text-white">Finish setting up the hub</p>
      <ol className="flex flex-wrap gap-x-5 gap-y-2 text-sm">
        {steps.map((step, i) => (
          <li key={step.href} className="flex items-center gap-2">
            <span
              className={`flex size-5 items-center justify-center rounded-full text-[0.6875rem] font-semibold ${
                step.done ? "bg-emerald-100 text-emerald-800" : "bg-[#1f7fd1] text-white"
              }`}
              aria-hidden
            >
              {step.done ? "✓" : i + 1}
            </span>
            {step.done ? (
              <span className="text-slate-500 line-through">{step.label}</span>
            ) : (
              <Link href={step.href} className="font-medium text-slate-900 underline decoration-slate-400 underline-offset-2">
                {step.label}
              </Link>
            )}
          </li>
        ))}
      </ol>
    </section>
  );
}

// Loaders ------------------------------------------------------------------------------------

async function loadUpcoming(supabase: SupabaseClient, now: number, ownerId?: string) {
  let query = supabase
    .from("content_items")
    .select("id, title, channel, status, scheduled_for")
    .in("status", ["draft", "in_review", "approved"])
    .gte("scheduled_for", new Date(now).toISOString())
    .lte("scheduled_for", new Date(now + 7 * DAY).toISOString())
    .order("scheduled_for")
    .limit(8);
  if (ownerId) query = query.eq("user_id", ownerId);
  const { data } = await query;
  return (data ?? []) as { id: string; title: string; channel: string; status: string; scheduled_for: string }[];
}

/** First-run steps for people who can finish the setup, until they are done. */
async function loadSetup(supabase: SupabaseClient, profile: Profile): Promise<SetupStep[]> {
  if (!can(profile, "models.manage")) return [];
  const [providers, models, docs, agents, { data: connected }] = await Promise.all([
    listProvidersWithStatus(supabase),
    listModels(supabase, true, "chat"),
    supabase.from("kb_documents").select("id", { count: "exact", head: true }),
    supabase.from("agents").select("id", { count: "exact", head: true }),
    supabase.rpc("connected_integrations"),
  ]);
  const defaultProvider = providers.find((p) => p.id === models[0]?.provider_id);
  return [
    { done: Boolean(defaultProvider && defaultProvider.keySource !== "missing"), label: "Add your AI key", href: "/models" },
    { done: Boolean(docs.count), label: "Add SAVI's documents", href: "/knowledge" },
    { done: Boolean(agents.count), label: "Create your first agent", href: "/agents" },
    { done: Boolean((connected as unknown[] | null)?.length), label: "Connect SAVI's accounts", href: "/setup" },
  ];
}
