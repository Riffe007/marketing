import { headers } from "next/headers";
import Link from "next/link";
import { AutomationKey } from "@/components/automation-key";
import { Notice } from "@/components/notice";
import { requireProfile } from "@/lib/auth";
import { describeTrigger, occasionsDue, todayIn, type Automation } from "@/lib/automations";
import { channelLabel } from "@/lib/channels";
import { observancesFor } from "@/lib/observances";
import { can } from "@/lib/policy";
import { updateAutomation } from "../automation-actions";
import { AutomationForm } from "./automation-form";

const when = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: "America/New_York" });
const dayLabel = new Intl.DateTimeFormat("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });

/** The next date a scheduled automation will act, looking up to a year ahead. */
function nextRun(automation: Automation, today: string, done: Set<string>) {
  if (automation.trigger_type === "webhook") return null;
  const start = new Date(`${today}T00:00:00Z`).getTime();
  for (let i = 0; i < 366; i++) {
    const day = new Date(start + i * 86400000).toISOString().slice(0, 10);
    const due = occasionsDue(automation, day);
    // Occasions it has already acted on are not "next".
    const pending = due.filter((o) => !done.has(o.key));
    if (pending.length) return { day, what: pending[0].vars.observance };
  }
  return null;
}

export default async function AutomationsPage({ searchParams }: PageProps<"/automations">) {
  const { supabase, profile } = await requireProfile();
  const { ok, error } = await searchParams;
  const canManage = can(profile, "automations.manage");
  const today = todayIn();

  const [{ data }, { data: runs }] = await Promise.all([
    supabase.from("automations").select("*, profiles(full_name, email)").order("created_at", { ascending: false }),
    supabase
      .from("automation_runs")
      .select("id, automation_id, run_key, at, status, pieces, error, campaign_id, campaigns(name)")
      .order("at", { ascending: false })
      .limit(200),
  ]);
  const automations = (data ?? []) as (Automation & { profiles: { full_name: string | null; email: string } | null })[];
  const host = (await headers()).get("host") ?? "";
  const origin = `${host.startsWith("localhost") || host.startsWith("127.") ? "http" : "https"}://${host}`;
  const year = Number(today.slice(0, 4));
  const observanceNames = [...new Set(observancesFor(year).map((o) => o.name))];

  return (
    <div className="min-w-0 space-y-4">
      <div>
        <h1 className="text-2xl font-semibold text-brand">Automations</h1>
        <p className="mt-1 max-w-3xl text-sm text-slate-600">
          Campaigns that create themselves. Each automation sets up a campaign, has the AI plan and write every piece,
          and puts them in the approvals inbox. Nothing is posted or sent until an approver approves it.
        </p>
      </div>
      <Notice ok={ok} error={error} />

      <div className={`grid gap-4 ${canManage ? "lg:grid-cols-[minmax(0,1fr)_minmax(0,460px)]" : ""}`}>
        <div className="min-w-0 space-y-4">
          {automations.length === 0 && (
            <div className="card flex min-h-48 items-center justify-center text-center text-sm text-slate-500">
              No automations yet.{canManage ? " Set one up on the right." : " An admin can set them up."}
            </div>
          )}
          {automations.map((a) => {
            const all = (runs ?? []).filter((r) => r.automation_id === a.id);
            const mine = all.slice(0, 5);
            const next = a.enabled ? nextRun(a, today, new Set(all.map((r) => r.run_key))) : null;
            return (
              <section key={a.id} className="card min-w-0 space-y-3">
                <div className="flex flex-wrap items-start gap-2">
                  <div className="mr-auto min-w-0">
                    <h2 className="font-semibold text-slate-900">{a.name}</h2>
                    <p className="text-sm text-slate-600">{describeTrigger(a)}</p>
                  </div>
                  <span
                    className={`rounded-full px-2 py-0.5 text-xs font-medium ${
                      a.enabled ? "bg-emerald-100 text-emerald-800" : "bg-slate-100 text-slate-600"
                    }`}
                  >
                    {a.enabled ? "On" : "Paused"}
                  </span>
                </div>
                <dl className="grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
                  <div>
                    <dt className="text-xs uppercase tracking-wide text-slate-500">Creates</dt>
                    <dd className="text-slate-800">
                      “{a.campaign_template.name}” on {a.campaign_template.channels.map(channelLabel).join(", ")}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs uppercase tracking-wide text-slate-500">Then</dt>
                    <dd className="text-slate-800">{a.auto_submit ? "Sends every piece for approval" : "Leaves the pieces as drafts"}</dd>
                  </div>
                  <div>
                    <dt className="text-xs uppercase tracking-wide text-slate-500">Next run</dt>
                    <dd className="text-slate-800">
                      {!a.enabled
                        ? "Paused"
                        : a.trigger_type === "webhook"
                          ? "Whenever the connected tool calls it"
                          : next
                            ? `${next.day === today ? "Today" : dayLabel.format(new Date(next.day))}${next.what ? ` (${next.what})` : ""}`
                            : "Nothing in the next year"}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs uppercase tracking-wide text-slate-500">Runs as</dt>
                    <dd className="text-slate-800">{a.profiles?.full_name ?? a.profiles?.email ?? "Unknown"}</dd>
                  </div>
                </dl>

                {mine.length > 0 && (
                  <ul className="space-y-1 border-t border-slate-200 pt-3 text-sm">
                    {mine.map((run) => (
                      <li key={run.id} className="flex flex-wrap items-baseline gap-x-3">
                        <span className="w-32 shrink-0 text-xs text-slate-500">{when.format(new Date(run.at))}</span>
                        {run.status === "done" && run.campaign_id ? (
                          <Link href={`/campaigns/${run.campaign_id}`} className="text-slate-900 underline">
                            {(run.campaigns as unknown as { name: string } | null)?.name ?? "Campaign"} ({run.pieces} pieces)
                          </Link>
                        ) : run.status === "failed" ? (
                          <span className="text-red-700">Failed: {run.error}</span>
                        ) : (
                          <span className="text-slate-600">Working…</span>
                        )}
                      </li>
                    ))}
                  </ul>
                )}

                {canManage && (
                  <div className="border-t border-slate-200 pt-3">
                    <form action={updateAutomation} className="flex flex-wrap gap-2">
                      <input type="hidden" name="id" value={a.id} />
                      <button className="btn-secondary" name="intent" value="run">
                        Run once now
                      </button>
                      <button className="btn-secondary" name="intent" value={a.enabled ? "disable" : "enable"}>
                        {a.enabled ? "Pause" : "Turn on"}
                      </button>
                      <button className="btn-danger ml-auto" name="intent" value="delete">
                        Delete
                      </button>
                    </form>
                    {a.trigger_type === "webhook" && <AutomationKey id={a.id} url={`${origin}/api/automations/${a.id}/trigger`} />}
                  </div>
                )}
              </section>
            );
          })}
        </div>

        {canManage && <AutomationForm observances={observanceNames} />}
      </div>
    </div>
  );
}
