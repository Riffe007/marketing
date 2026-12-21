import type { SupabaseClient } from "@supabase/supabase-js";
import type { Profile } from "@/lib/auth";
import { CHANNEL_IDS } from "@/lib/channels";
import { observancesFor } from "@/lib/observances";
import { planCampaign } from "@/lib/planner";
import { audit } from "@/lib/policy";
import { WEEKDAYS } from "@/lib/weekdays";

/** Automated campaigns: when something happens, create a campaign, have the AI draft it, and send it for approval. */

export type TriggerType = "weekly" | "monthly" | "observance" | "webhook";

export type Automation = {
  id: string;
  name: string;
  enabled: boolean;
  owner_id: string;
  trigger_type: TriggerType;
  trigger_config: {
    /** weekly: 0 (Sunday) to 6 (Saturday) */
    weekday?: number;
    /** monthly: 1 to 31; short months use their last day */
    day?: number;
    /** observance: how many days ahead to start */
    lead_days?: number;
    /** observance: names to act on; empty or missing means all of them */
    observances?: string[];
  };
  campaign_template: {
    /** May contain {month}, {year}, {date}, {observance}, or {anything} sent by a connected tool. */
    name: string;
    goal?: string;
    audience?: string;
    key_message?: string;
    channels: string[];
    /** Days from the trigger to the campaign's first day. */
    start_in_days?: number;
    length_days?: number;
  };
  auto_submit: boolean;
  created_at?: string;
};

/** A weekly or monthly run missed on its day (the timer was down) is made up this many days later. */
const CATCH_UP_DAYS = 3;

const TZ = "America/New_York";
const isoDay = new Intl.DateTimeFormat("en-CA", { timeZone: TZ }); // YYYY-MM-DD
const monthName = new Intl.DateTimeFormat("en-US", { month: "long", timeZone: "UTC" });
const longDate = new Intl.DateTimeFormat("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });

/** Today's date in SAVI's time zone, as YYYY-MM-DD. */
export const todayIn = (now = new Date()) => isoDay.format(now);
const asDate = (day: string) => new Date(`${day}T00:00:00Z`);
const addDays = (day: string, n: number) => new Date(asDate(day).getTime() + n * 86400000).toISOString().slice(0, 10);

/** One occasion an automation should act on. */
export type Occasion = {
  /** Unique per automation, so an occasion is only ever acted on once. */
  key: string;
  start: string;
  end: string;
  vars: Record<string, string>;
  /** Extra guidance for the writer, such as the tone an observance calls for. */
  note?: string;
};

const baseVars = (day: string) => ({
  month: monthName.format(asDate(day)),
  year: day.slice(0, 4),
  date: longDate.format(asDate(day)),
});

/**
 * An occasion dated from `today` by the template's start and length, with the
 * {month}, {year} and {date} of its first day. Scheduled, manual and webhook
 * runs all date their campaigns this way; `extra` adds or overrides variables.
 */
export function occasionFrom(automation: Automation, today: string, key: string, extra: Record<string, string> = {}): Occasion {
  const template = automation.campaign_template;
  const start = addDays(today, Math.max(0, template.start_in_days ?? 0));
  const length = Math.max(1, template.length_days ?? 14);
  return { key, start, end: addDays(start, length - 1), vars: { ...baseVars(start), ...extra } };
}

/** The occasions due on `today`. Pure, so the schedule logic can be reasoned about and tested on its own. */
export function occasionsDue(automation: Automation, today: string): Occasion[] {
  const { trigger_type: type, trigger_config: config } = automation;

  if (type === "weekly" || type === "monthly") {
    // The most recent scheduled day within the catch-up window. Its date is the occasion's key,
    // so a day is acted on once whether the timer ran on it or a day or two later. Days before
    // the automation was set up are never made up.
    const createdDay = automation.created_at ? todayIn(new Date(automation.created_at)) : null;
    for (let back = 0; back <= CATCH_UP_DAYS; back++) {
      const day = addDays(today, -back);
      const date = asDate(day);
      const lastDay = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate();
      const scheduled =
        type === "weekly"
          ? date.getUTCDay() === (config.weekday ?? 1)
          : date.getUTCDate() === Math.min(config.day ?? 1, lastDay);
      if (!scheduled) continue;
      if (createdDay && day < createdDay) return [];
      return [occasionFrom(automation, today, day)];
    }
    return [];
  }

  if (type === "observance") {
    const lead = Math.max(1, config.lead_days ?? 14);
    const year = Number(today.slice(0, 4));
    const wanted = config.observances?.length ? config.observances : null;
    return [...observancesFor(year), ...observancesFor(year + 1)]
      .filter((o) => !wanted || wanted.includes(o.name))
      // Due from the lead date until the day itself, so a missed timer run is caught up.
      .filter((o) => addDays(o.date, -lead) <= today && today < o.date)
      .map((o) => ({
        key: `${o.date}:${o.name}`,
        start: today,
        end: o.date,
        vars: { ...baseVars(o.date), observance: o.name },
        note: o.note,
      }));
  }

  return []; // webhook automations fire when called, not on a date
}

/** A plain description of when an automation runs. */
export function describeTrigger(a: Automation) {
  const c = a.trigger_config;
  if (a.trigger_type === "weekly") return `Every ${WEEKDAYS[c.weekday ?? 1]}`;
  if (a.trigger_type === "monthly") return `On day ${c.day ?? 1} of every month`;
  if (a.trigger_type === "observance") {
    const which = c.observances?.length ? c.observances.join(", ") : "every observance on the calendar";
    return `${c.lead_days ?? 14} days before ${which}`;
  }
  return "When a connected tool calls it";
}

const fill = (text: string | undefined, vars: Record<string, string>) =>
  (text ?? "").replace(/\{(\w+)\}/g, (whole, name) => vars[name] ?? whole).trim();

export type RunResult = { status: "done" | "failed" | "skipped"; campaignId?: string; pieces?: number; error?: string };

/** A run still "running" after this long was cut off (the server stopped it) and may be retried. */
const STALE_RUN_MS = 15 * 60 * 1000;

/** How many times one occasion is tried in all before it is left as failed. */
export const MAX_ATTEMPTS = 3;

/** How far back the timer looks for failed scheduled runs to try again. */
const RETRY_WINDOW_DAYS = 7;

/**
 * Claims an occasion so it is only acted on once, even if two runs overlap.
 * Returns the run's id, or null when it has already been handled. A run that
 * failed, or was cut off part-way, is reclaimed (up to MAX_ATTEMPTS tries in
 * all) and the half-made campaign it left removed. A run that succeeded is
 * never claimed again. Throws when the database gives an error, so the caller
 * reports it instead of treating the occasion as already handled.
 */
export async function claimOccasion(db: SupabaseClient, automationId: string, key: string): Promise<number | null> {
  const { data: run, error: insertError } = await db
    .from("automation_runs")
    .insert({ automation_id: automationId, run_key: key })
    .select("id")
    .single();
  if (run) return run.id;
  // 23505 means this occasion already has a run. Anything else is a real failure.
  if (insertError?.code !== "23505") claimFailed(automationId, key, insertError?.message);

  const { data: existing, error: readError } = await db
    .from("automation_runs")
    .select("id, status, at, attempts, campaign_id")
    .eq("automation_id", automationId)
    .eq("run_key", key)
    .maybeSingle();
  if (readError) claimFailed(automationId, key, readError.message);
  if (!existing) return null;
  const cutOff = existing.status === "running" && new Date(existing.at).getTime() < Date.now() - STALE_RUN_MS;
  if (existing.status !== "failed" && !cutOff) return null;
  if (existing.attempts >= MAX_ATTEMPTS) {
    // Out of tries: a run that was cut off is shown as failed rather than running for ever.
    if (cutOff) {
      await db
        .from("automation_runs")
        .update({ status: "failed", error: `Stopped part-way ${MAX_ATTEMPTS} times; not tried again.` })
        .eq("id", existing.id)
        .eq("status", "running");
    }
    return null;
  }

  // Matching on status and attempts means only one of two overlapping runs gets it.
  const { data: reclaimed, error: updateError } = await db
    .from("automation_runs")
    .update({ status: "running", at: new Date().toISOString(), attempts: existing.attempts + 1, campaign_id: null, error: null })
    .eq("id", existing.id)
    .eq("status", existing.status)
    .eq("attempts", existing.attempts)
    .select("id")
    .maybeSingle();
  if (updateError) claimFailed(automationId, key, updateError.message);
  if (!reclaimed) return null;
  if (existing.campaign_id) {
    await db.from("content_items").delete().eq("campaign_id", existing.campaign_id).in("status", ["draft", "in_review"]);
    await db.from("campaigns").delete().eq("id", existing.campaign_id);
  }
  return reclaimed.id;
}

function claimFailed(automationId: string, key: string, message = "no reply from the database"): never {
  console.error(`[automations] could not claim occasion "${key}" of automation ${automationId}: ${message}`);
  throw new Error(`The automation could not be started: ${message}`);
}

/**
 * Acts on one occasion: creates the campaign in the owner's name, has the AI
 * plan and draft it, and (if set) sends the drafts for approval. It never
 * approves anything. `db` is the server's own client. Pass `runId` when the
 * occasion has already been claimed with claimOccasion.
 */
export async function runAutomation(
  db: SupabaseClient,
  automation: Automation,
  occasion: Occasion,
  runId?: number,
): Promise<RunResult> {
  let claimed = runId ?? null;
  if (claimed === null) {
    try {
      claimed = await claimOccasion(db, automation.id, occasion.key);
    } catch (error) {
      return { status: "failed", error: error instanceof Error ? error.message : "The automation could not be started." };
    }
    if (claimed === null) return { status: "skipped" };
  }
  const id = claimed;

  const finish = async (result: RunResult) => {
    await db
      .from("automation_runs")
      .update({ status: result.status, campaign_id: result.campaignId ?? null, pieces: result.pieces ?? null, error: result.error ?? null })
      .eq("id", id);
    await audit(db, {
      actorId: automation.owner_id,
      type: result.status === "done" ? "automation.ran" : "automation.failed",
      detail: { automation: automation.name, occasion: occasion.key, ...result },
      ok: result.status === "done",
    });
    return result;
  };

  let campaignId: string | undefined;
  try {
    const { data: owner } = await db.from("profiles").select("*").eq("id", automation.owner_id).maybeSingle();
    if (!owner) throw new Error("The person this automation runs for no longer has an account.");
    // Runs with the server key, so the database's "active accounts only" rule does not apply here.
    if (!owner.active || owner.role !== "admin") throw new Error("The person this automation runs for no longer has access to automations.");

    const template = automation.campaign_template;
    const name = fill(template.name, occasion.vars).slice(0, 120) || automation.name;
    const { data: campaign, error } = await db
      .from("campaigns")
      .insert({
        name,
        goal: fill(template.goal, occasion.vars) || null,
        audience: template.audience || null,
        key_message: [fill(template.key_message, occasion.vars), occasion.note].filter(Boolean).join("\n") || null,
        channels: template.channels.filter((c) => CHANNEL_IDS.includes(c)),
        start_date: occasion.start,
        end_date: occasion.end,
        status: "active",
        owner_id: automation.owner_id,
        automation_id: automation.id,
      })
      .select("*")
      .single();
    if (error || !campaign) throw new Error(error?.message ?? "The campaign could not be created.");
    campaignId = campaign.id;
    // Recorded straight away so a retry after a cut-off run can clear it up.
    await db.from("automation_runs").update({ campaign_id: campaignId }).eq("id", id);

    const pieces = await planCampaign(db, campaign, owner as Profile, true);

    if (automation.auto_submit) {
      await db.from("content_items").update({ status: "in_review" }).eq("campaign_id", campaign.id).eq("status", "draft");
    }
    return finish({ status: "done", campaignId, pieces });
  } catch (error) {
    console.error(`Automation "${automation.name}" failed`, error);
    return finish({ status: "failed", campaignId, error: error instanceof Error ? error.message : "The automation failed." });
  }
}

/**
 * Every enabled automation's occasions due today, plus recent scheduled runs
 * that failed and have tries left. The timer runs each one separately.
 * Observances stay due until their day, so they come round again anyway; a
 * failed weekly or monthly occasion is retried under its original key, dated
 * from today. (A webhook run is retried when the tool sends the same id again.)
 */
export async function dueOccasions(db: SupabaseClient, today = todayIn()) {
  const [{ data, error }, { data: failed, error: failedError }] = await Promise.all([
    db.from("automations").select("*").eq("enabled", true),
    db
      .from("automation_runs")
      .select("automation_id, run_key")
      .eq("status", "failed")
      .lt("attempts", MAX_ATTEMPTS)
      .gte("at", new Date(asDate(today).getTime() - RETRY_WINDOW_DAYS * 86400000).toISOString()),
  ]);
  if (error) console.error("[automations] could not load automations", error.message);
  if (failedError) console.error("[automations] could not load failed runs to retry", failedError.message);

  const automations = (data ?? []) as Automation[];
  let due = automations.flatMap((automation) =>
    occasionsDue(automation, today).map((occasion) => ({ automation, occasion })),
  );

  // Occasions stay due for a few days so a missed timer run is made up. Leave out the ones
  // already handled, so the timer (every ten minutes) does not start a request for each again.
  if (due.length) {
    const { data: handled } = await db
      .from("automation_runs")
      .select("automation_id, run_key, status, attempts, at")
      .in("automation_id", [...new Set(due.map((d) => d.automation.id))])
      .in("run_key", [...new Set(due.map((d) => d.occasion.key))]);
    const done = new Set(
      (handled ?? [])
        .filter((r) =>
          r.status === "done" ||
          (r.status === "failed" && r.attempts >= MAX_ATTEMPTS) ||
          // A run still going is left alone; one cut off long ago is due again.
          (r.status === "running" && new Date(r.at).getTime() >= Date.now() - STALE_RUN_MS),
        )
        .map((r) => `${r.automation_id}|${r.run_key}`),
    );
    due = due.filter((d) => !done.has(`${d.automation.id}|${d.occasion.key}`));
  }
  for (const run of failed ?? []) {
    const automation = automations.find((a) => a.id === run.automation_id);
    if (automation?.trigger_type !== "weekly" && automation?.trigger_type !== "monthly") continue;
    if (due.some((d) => d.automation.id === automation.id && d.occasion.key === run.run_key)) continue;
    due.push({ automation, occasion: occasionFrom(automation, today, run.run_key) });
  }
  return due;
}
