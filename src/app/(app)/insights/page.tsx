import Link from "next/link";
import { ArrowRight, EyeOff, Info, Lightbulb, ShieldAlert, Trophy, Trash2, type LucideIcon } from "lucide-react";
import { PageHeader, Panel } from "@/components/charts/figures";
import { requireProfile } from "@/lib/auth";
import { findInsights, type Finding } from "@/lib/insights";
import { loadCampaignBoard } from "@/lib/monitoring";
import { can } from "@/lib/policy";
import { loadBenchmarks, loadPieces, scopeFilter } from "@/lib/report-data";
import { loadSalesforce } from "@/lib/salesforce";
import { deleteInsight } from "../insight-actions";
import { AnalysisPanel } from "./analysis-panel";
import { SalesforcePanel, type SalesforceSync } from "./salesforce-panel";
import { dateOnly, periodLabel, type InsightScope } from "./scope";

const DAY = 24 * 60 * 60 * 1000;
const PERIODS = [7, 30, 90] as const;
/** Server components render once per request, so reading the clock here is stable for the page. */
const requestTime = () => Date.now();
const dateTime = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  year: "numeric",
  hour: "numeric",
  minute: "2-digit",
  timeZone: "America/New_York",
});

// Each kind of finding carries an icon and a word, so it never depends on colour alone.
const KIND: Record<Finding["kind"], { word: string; icon: LucideIcon; cls: string }> = {
  risk: { word: "Risk", icon: ShieldAlert, cls: "text-red-700 bg-red-50" },
  win: { word: "Win", icon: Trophy, cls: "text-emerald-700 bg-emerald-50" },
  gap: { word: "Blind spot", icon: EyeOff, cls: "text-amber-900 bg-amber-50" },
  info: { word: "Note", icon: Info, cls: "text-slate-600 bg-slate-50" },
};

type Person = { full_name: string | null; email: string } | null;
type SavedRow = {
  id: string;
  created_at: string;
  created_by: string | null;
  scope: InsightScope | null;
  title: string;
  body: string;
  model: string | null;
  pieces: number | null;
  profiles: Person | Person[];
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function InsightsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { supabase, profile } = await requireProfile();
  const params = await searchParams;
  const now = requestTime();
  // Dates arrive from Analytics ("Open Insights"); choosing a period here replaces them.
  const DATE = /^\d{4}-\d{2}-\d{2}$/;
  const customFrom = !params.days && typeof params.from === "string" && DATE.test(params.from) ? params.from : undefined;
  const customTo = customFrom && typeof params.to === "string" && DATE.test(params.to) && params.to >= customFrom ? params.to : undefined;
  const custom = customFrom ? { from: customFrom, to: customTo ?? dateOnly(now) } : null;
  const days = custom
    ? Math.round((Date.parse(custom.to) - Date.parse(custom.from)) / DAY) + 1
    : (PERIODS.find((d) => String(d) === params.days) ?? 30);
  const campaign = typeof params.campaign === "string" && params.campaign ? params.campaign : undefined;
  // One person's work, for leaders; anyone else asking for someone else's gets their own.
  const asked = typeof params.person === "string" && UUID.test(params.person) ? params.person : undefined;
  const person = scopeFilter({ userId: asked }, profile).userId;

  // The period ends today (or on the chosen end date); the one before is the same length, just before it.
  const end = custom ? Date.parse(custom.to) : now;
  const to = dateOnly(end);
  const from = dateOnly(end - (days - 1) * DAY);
  const prevTo = dateOnly(end - days * DAY);
  const prevFrom = dateOnly(end - (2 * days - 1) * DAY);
  const periodName = periodLabel(from, to, dateOnly(now));

  let approvals = supabase
    .from("content_items")
    .select("submitted_at, approved_at")
    .gte("approved_at", `${from}T00:00:00Z`)
    .not("submitted_at", "is", null)
    .limit(2000);
  if (campaign) approvals = approvals.eq("campaign_id", campaign);
  if (person) approvals = approvals.eq("user_id", person);

  const leader = can(profile, "content.viewAll");
  const [current, previous, benchmarks, board, { data: campaigns }, { data: people }, { data: approved }, { data: saved }, crm, { data: sync }] = await Promise.all([
    loadPieces(supabase, { from, to, campaign, userId: person }),
    loadPieces(supabase, { from: prevFrom, to: prevTo, campaign, userId: person }),
    loadBenchmarks(supabase),
    loadCampaignBoard(supabase, now, person, campaign),
    supabase.from("campaigns").select("id, name").order("created_at", { ascending: false }),
    leader ? supabase.from("profiles").select("id, full_name, email").eq("active", true).order("full_name") : Promise.resolve({ data: null }),
    approvals,
    supabase
      .from("insight_reports")
      .select("id, created_at, created_by, scope, title, body, model, pieces, profiles(full_name, email)")
      .order("created_at", { ascending: false })
      .limit(25),
    // Salesforce totals: the database gives them to leaders only, and they are not about one person.
    leader && !person ? loadSalesforce(supabase, campaign) : Promise.resolve([]),
    leader && !person ? supabase.from("salesforce_sync").select("synced_at, error, lead_sources").maybeSingle() : Promise.resolve({ data: null }),
  ]);

  const approvalHours = (approved ?? [])
    .map((r) => (Date.parse(r.approved_at as string) - Date.parse(r.submitted_at as string)) / (60 * 60 * 1000))
    .filter((h) => Number.isFinite(h) && h >= 0);

  const findings = findInsights({ current, previous, benchmarks, campaigns: board, days, now, approvalHours, salesforce: crm });
  const nothingYet = !current.length && !previous.length && !board.length;
  const hasResults = current.some((p) => p.metrics);
  const campaignName = campaign ? ((campaigns ?? []).find((c) => c.id === campaign)?.name ?? "This campaign") : null;
  const isAdmin = can(profile, "activity.view");

  return (
    <div className="min-w-0 space-y-6">
      <PageHeader
        title="Insights"
        description="What the results say: what is working, what needs attention, and what the numbers cannot tell yet."
        actions={
          <form className="flex flex-wrap items-end gap-2">
            {custom && (
              <>
                <input type="hidden" name="from" value={custom.from} />
                <input type="hidden" name="to" value={custom.to} />
              </>
            )}
            <div>
              <label className="label" htmlFor="days">
                Period
              </label>
              <select id="days" name="days" className="input" defaultValue={custom ? "" : String(days)}>
                {custom && <option value="">{periodName}</option>}
                {PERIODS.map((d) => (
                  <option key={d} value={d}>
                    Last {d} days
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="label" htmlFor="campaign">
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
            {leader && (
              <div>
                <label className="label" htmlFor="person">
                  Person
                </label>
                <select id="person" name="person" className="input" defaultValue={person ?? ""}>
                  <option value="">Everyone</option>
                  {(people ?? []).map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.full_name || p.email}
                    </option>
                  ))}
                </select>
              </div>
            )}
            <button className="btn-secondary">Show</button>
          </form>
        }
      />

      {nothingYet ? (
        <Panel title="What stands out">
          <div className="flex flex-col items-center gap-3 py-10 text-center">
            <Lightbulb className="size-8 text-slate-500" aria-hidden />
            <p className="font-display text-lg font-semibold text-white">No results to learn from yet</p>
            <p className="max-w-md text-sm text-slate-500">
              Insights appear once campaigns are running and posted pieces have their results recorded. Start with a campaign, or add
              results to pieces that have already gone out.
            </p>
            <div className="flex flex-wrap justify-center gap-2">
              <Link href="/campaigns" className="btn">
                Plan a campaign
              </Link>
              <Link href="/reports" className="btn-secondary">
                Record results
              </Link>
            </div>
          </div>
        </Panel>
      ) : (
        <Panel title="What stands out" action={<span className="eyebrow">{`${periodName} · ${campaignName ?? "All campaigns"}`}</span>}>
          <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {findings.map((f) => (
              <FindingCard key={f.id} finding={f} />
            ))}
          </ul>
          <p className="mt-3 text-xs text-slate-500">
            Worked out by fixed rules from recorded results, compared with the {days} days before and with the benchmarks.
          </p>
        </Panel>
      )}

      {sync && <SalesforcePanel rows={crm} sync={sync as SalesforceSync} campaigns={campaigns ?? []} />}

      <Panel title="AI analysis">
        <AnalysisPanel filter={{ from, to, ...(campaign ? { campaign } : {}), ...(person ? { person } : {}) }} hasResults={hasResults} />
      </Panel>

      <Panel title="Saved analyses" flush>
        {!saved?.length ? (
          <p className="panel-body text-sm text-slate-500">No analyses saved yet. Each one you run above is kept here for the team.</p>
        ) : (
          <ul className="divide-y divide-white/5">
            {(saved as unknown as SavedRow[]).map((r) => {
              const person = Array.isArray(r.profiles) ? r.profiles[0] : r.profiles;
              const mayDelete = isAdmin || r.created_by === profile.id;
              const scope = r.scope ?? {};
              return (
                <li key={r.id} className="px-4 py-3">
                  <details className="group">
                    <summary className="flex cursor-pointer list-none flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="font-medium text-white">{r.title}</p>
                        <p className="mt-0.5 text-xs text-slate-500">
                          {periodLabel(scope.from, scope.to, dateOnly(Date.parse(r.created_at)))}
                          {scope.from && scope.to ? ` (${scope.from} to ${scope.to})` : ""} ·{" "}
                          {scope.campaign ? (scope.campaign_name ?? "One campaign") : "All campaigns"}
                          {r.pieces !== null ? ` · ${r.pieces} pieces` : ""}
                        </p>
                        <p className="text-xs text-slate-500">
                          {person?.full_name || person?.email || "Someone"} · {dateTime.format(new Date(r.created_at))}
                        </p>
                      </div>
                      <span className="text-xs text-slate-500 group-open:hidden">Show</span>
                      <span className="hidden text-xs text-slate-500 group-open:inline">Hide</span>
                    </summary>
                    <p className="mt-3 whitespace-pre-wrap text-sm leading-relaxed text-slate-700">{r.body}</p>
                    <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                      <p className="text-xs text-slate-500">Written by AI{r.model ? ` (${r.model})` : ""}. Check it against what you know.</p>
                      {mayDelete && (
                        <form action={deleteInsight}>
                          <input type="hidden" name="id" value={r.id} />
                          <button className="btn-ghost text-xs" aria-label={`Delete the analysis “${r.title}”`}>
                            <Trash2 className="size-3.5" aria-hidden />
                            Delete
                          </button>
                        </form>
                      )}
                    </div>
                  </details>
                </li>
              );
            })}
          </ul>
        )}
      </Panel>
    </div>
  );
}

function FindingCard({ finding }: { finding: Finding }) {
  const k = KIND[finding.kind];
  const Icon = k.icon;
  return (
    <li className="panel flex flex-col gap-2 p-4">
      <span className={`inline-flex w-fit items-center gap-1 rounded-full px-2 py-0.5 text-[0.6875rem] font-medium ${k.cls}`}>
        <Icon className="size-3" aria-hidden />
        {k.word}
      </span>
      <p className="font-medium text-white">{finding.title}</p>
      <p className="text-sm text-slate-500">{finding.detail}</p>
      {finding.href && (
        <Link href={finding.href} className="mt-auto inline-flex items-center gap-1 pt-1 text-xs font-medium text-[#338ced] hover:underline">
          Look closer <ArrowRight className="size-3" aria-hidden />
        </Link>
      )}
    </li>
  );
}
