import Link from "next/link";
import { notFound } from "next/navigation";
import { AlertTriangle, CheckCircle2, CircleDashed, KeyRound, Plug, ShieldCheck, UsersRound, XCircle } from "lucide-react";
import { Panel, PageHeader } from "@/components/charts/figures";
import { Notice } from "@/components/notice";
import { requireProfile } from "@/lib/auth";
import { hubOrigin } from "@/lib/origin";
import { can } from "@/lib/policy";
import { SECRETS_SETUP_MESSAGE, secretsAvailable } from "@/lib/secrets";
import { getSettings } from "@/lib/settings";
import { disableScheduler, enableScheduler, runSchedulerNow, saveSettings } from "../settings-actions";

const when = new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeStyle: "short", timeZone: "America/New_York" });

type SchedulerStatus = {
  enabled: boolean;
  schedule: string | null;
  hub_url: string | null;
  last_call_at: string | null;
  last_status: number | null;
  last_error: string | null;
};

/** How the hub answered the database scheduler's latest call, as icon and words. */
function lastCall(status: SchedulerStatus | null) {
  if (!status?.last_call_at) return { icon: CircleDashed, tone: "text-slate-400", text: "No calls yet." };
  const at = when.format(new Date(status.last_call_at));
  if (status.last_status && status.last_status < 300) return { icon: CheckCircle2, tone: "text-emerald-400", text: `The hub answered at ${at}.` };
  if (status.last_status === 401) {
    return { icon: XCircle, tone: "text-red-400", text: `At ${at} the hub refused the scheduler's secret. Turn the scheduler on again to renew it.` };
  }
  if (status.last_status) return { icon: XCircle, tone: "text-red-400", text: `At ${at} the hub answered with an error (${status.last_status}).` };
  return {
    icon: XCircle,
    tone: "text-red-400",
    text: `At ${at} the hub could not be reached${status.last_error ? `: ${status.last_error}` : ""}. Check the address.`,
  };
}

export default async function SettingsPage({ searchParams }: PageProps<"/settings">) {
  const { supabase, profile } = await requireProfile();
  if (!can(profile, "settings.manage")) notFound();
  const { ok, error } = await searchParams;

  const [settings, { data: statusRows, error: statusError }, { data: admins }, { data: lastRun }] = await Promise.all([
    getSettings(),
    supabase.rpc("scheduler_status"),
    supabase.from("profiles").select("id, email, full_name").eq("role", "admin").eq("active", true).order("created_at"),
    supabase.from("scheduler_runs").select("at, ok, sent, failed, blocked_reason").order("at", { ascending: false }).limit(1).maybeSingle(),
  ]);
  const status = ((statusRows as SchedulerStatus[] | null) ?? [])[0] ?? null;
  const call = lastCall(status);
  const adminCount = admins?.length ?? 0;
  const suggestedUrl = status?.hub_url ?? settings.hubUrl ?? hubOrigin();

  return (
    <div className="space-y-6">
      <PageHeader
        title="Settings"
        description="Everything the hub needs is set here and kept in the database, so it survives every deployment and nobody has to change the hosting setup."
      />
      <Notice ok={ok} error={error} />
      {!secretsAvailable() && (
        <p className="rounded-md border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-200">{SECRETS_SETUP_MESSAGE}</p>
      )}

      <div className="grid gap-6 lg:grid-cols-2">
        <Panel title="Keys and connections">
          <p className="text-sm text-slate-400">
            Paste keys on these screens. They are encrypted in the database&apos;s vault, never shown again, and used by
            every part of the hub straight away.
          </p>
          <ul className="mt-4 space-y-3 text-sm">
            <li className="flex gap-3">
              <KeyRound className="mt-0.5 size-4 shrink-0 text-slate-400" aria-hidden />
              <span>
                <Link href="/models" className="font-medium text-white hover:underline">
                  AI models
                </Link>
                <span className="text-slate-400">: OpenAI, Anthropic and other AI providers. The OpenAI key also powers knowledge search.</span>
              </span>
            </li>
            <li className="flex gap-3">
              <Plug className="mt-0.5 size-4 shrink-0 text-slate-400" aria-hidden />
              <span>
                <Link href="/integrations" className="font-medium text-white hover:underline">
                  Integrations
                </Link>
                <span className="text-slate-400">
                  : email sending, Salesforce, webhooks, any other API with a key, and apps that sign in. An admin&apos;s
                  connection works at once; anyone else&apos;s waits for an approver.
                </span>
              </span>
            </li>
          </ul>
        </Panel>

        <Panel title="Administrators">
          <ul className="space-y-2 text-sm">
            {(admins ?? []).map((a) => (
              <li key={a.id} className="flex items-center gap-2">
                <ShieldCheck className="size-4 text-emerald-400" aria-hidden />
                <span className="text-white">{a.full_name || a.email}</span>
                {a.full_name && <span className="text-slate-500">{a.email}</span>}
                {a.id === profile.id && <span className="text-xs text-slate-500">(you)</span>}
              </li>
            ))}
          </ul>
          {adminCount < 2 ? (
            <p className="mt-4 flex gap-2 rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-sm text-amber-200">
              <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
              <span>
                The hub should have two admins, so SAVI is never locked out if one is away.{" "}
                <Link href="/users?role=admin#invite" className="font-medium underline">
                  Invite an admin from SAVI
                </Link>
                .
              </span>
            </p>
          ) : (
            <p className="mt-4 flex items-center gap-2 text-sm text-slate-400">
              <UsersRound className="size-4" aria-hidden /> {adminCount} admins. The hub always keeps at least one.
            </p>
          )}
        </Panel>

        <Panel title="Scheduler">
          <p className="text-sm text-slate-400">
            Every 10 minutes the database calls the hub to send approved posts and emails when their time comes, start
            automations, read new documents into the knowledge graph and send reminders.
          </p>
          {statusError ? (
            <p className="mt-4 text-sm text-red-400">The scheduler&apos;s status could not be read: {statusError.message}</p>
          ) : (
            <dl className="mt-4 grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
              <dt className="text-slate-500">Status</dt>
              <dd className="flex items-center gap-1.5 text-white">
                {status?.enabled ? (
                  <>
                    <CheckCircle2 className="size-4 text-emerald-400" aria-hidden /> On, every 10 minutes
                  </>
                ) : (
                  <>
                    <CircleDashed className="size-4 text-slate-400" aria-hidden /> Off
                  </>
                )}
              </dd>
              <dt className="text-slate-500">Latest call</dt>
              <dd className="flex gap-1.5 text-slate-300">
                <call.icon className={`mt-0.5 size-4 shrink-0 ${call.tone}`} aria-hidden /> {call.text}
              </dd>
              <dt className="text-slate-500">Latest run</dt>
              <dd className="text-slate-300">
                {lastRun
                  ? `${when.format(new Date(lastRun.at))}: ${lastRun.blocked_reason ?? (lastRun.ok ? `${lastRun.sent} sent, ${lastRun.failed} failed` : "finished with problems")}`
                  : "None yet."}
              </dd>
            </dl>
          )}
          <form action={enableScheduler} className="mt-4 space-y-2">
            <label className="label" htmlFor="hub_url">
              The hub&apos;s address
            </label>
            <input id="hub_url" name="hub_url" type="url" className="input" defaultValue={suggestedUrl} required />
            <div className="flex flex-wrap gap-2 pt-1">
              <button className="btn-primary">{status?.enabled ? "Save address" : "Turn on"}</button>
              {status?.enabled && (
                <>
                  <button formAction={runSchedulerNow} formNoValidate className="btn-secondary">
                    Run now
                  </button>
                  <button formAction={disableScheduler} formNoValidate className="btn-secondary">
                    Turn off
                  </button>
                </>
              )}
            </div>
          </form>
        </Panel>

        <Panel title="Sign-up, AI limits and personal keys">
          <form action={saveSettings} className="space-y-4">
            <div>
              <label className="label" htmlFor="allowed_email_domains">
                Email domains that may sign up
              </label>
              <input
                id="allowed_email_domains"
                name="allowed_email_domains"
                className="input"
                placeholder="savivets.org"
                defaultValue={settings.allowedEmailDomains.join(", ")}
              />
              <p className="mt-1 text-xs text-slate-500">
                Invitations are still required. Leave it empty to accept an invited address at any domain.
              </p>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label className="label" htmlFor="ai_daily_request_limit">
                  AI requests per person per day
                </label>
                <input
                  id="ai_daily_request_limit"
                  name="ai_daily_request_limit"
                  type="number"
                  min={0}
                  max={100000}
                  className="input"
                  defaultValue={settings.aiDailyRequestLimit}
                />
              </div>
              <div>
                <label className="label" htmlFor="ai_daily_media_limit">
                  Images and videos per person per day
                </label>
                <input
                  id="ai_daily_media_limit"
                  name="ai_daily_media_limit"
                  type="number"
                  min={0}
                  max={10000}
                  className="input"
                  defaultValue={settings.aiDailyMediaLimit}
                />
              </div>
            </div>
            <p className="text-xs text-slate-500">0 turns a limit off. The limits keep a lost password or a runaway automation from running up the AI bill.</p>
            <label className="flex items-start gap-2 text-sm text-slate-300">
              <input
                type="checkbox"
                name="personal_ai_keys"
                className="mt-1"
                defaultChecked={settings.personalAiKeys}
              />
              <span>
                Let people add their own AI keys
                <span className="block text-xs text-slate-500">
                  Each person can then paste their own OpenAI, Claude or Gemini key on their profile. Only they can use
                  it, and it is billed to them. Shared accounts and who may use them are set under AI models.
                </span>
              </span>
            </label>
            <button className="btn-primary">Save settings</button>
          </form>
        </Panel>
      </div>
    </div>
  );
}
