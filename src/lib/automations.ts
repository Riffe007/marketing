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
};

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

/** The occasions due on `today`. Pure, so the schedule logic can be reasoned about and tested on its own. */
export function occasionsDue(automation: Automation, today: string): Occasion[] {
  const { trigger_type: type, trigger_config: config, campaign_template: template } = automation;
  const length = Math.max(1, template.length_days ?? 14);

  if (type === "weekly" || type === "monthly") {
    const date = asDate(today);
    const lastDay = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate();
    const due =
      type === "weekly"
        ? date.getUTCDay() === (config.weekday ?? 1)
        : date.getUTCDate() === Math.min(config.day ?? 1, lastDay);
    if (!due) return [];
    const start = addDays(today, Math.max(0, template.start_in_days ?? 0));
    return [{ key: today, start, end: addDays(start, length - 1), vars: baseVars(start) }];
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

/**
 * Claims an occasion so it is only acted on once, even if two runs overlap.
 * Returns the run's id, or null when it has already been handled. A run that
 * was cut off part-way is reclaimed, and the half-made campaign it left removed.
 */
export async function claimOccasion(db: SupabaseClient, automationId: string, key: string): Promise<number | null> {
  const { data: run } = await db
    .from("automation_runs")
    .insert({ automation_id: automationId, run_key: key })
    .select("id")
    .single();
  if (run) return run.id;

  const { data: stale } = await db
    .from("automation_runs")
    .select("id, campaign_id")
    .eq("automation_id", automationId)
    .eq("run_key", key)
    .eq("status", "running")
    .lt("at", new Date(Date.now() - STALE_RUN_MS).toISOString())
    .maybeSingle();
  if (!stale) return null;
  const { data: reclaimed } = await db
    .from("automation_runs")
    .update({ at: new Date().toISOString(), campaign_id: null })
    .eq("id", stale.id)
    .eq("status", "running")
    .lt("at", new Date(Date.now() - STALE_RUN_MS).toISOString())
    .select("id")
    .maybeSingle();
  if (!reclaimed) return null;
  if (stale.campaign_id) {
    await db.from("content_items").delete().eq("campaign_id", stale.campaign_id).in("status", ["draft", "in_review"]);
    await db.from("campaigns").delete().eq("id", stale.campaign_id);
  }
  return reclaimed.id;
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
  const id = runId ?? (await claimOccasion(db, automation.id, occasion.key));
  if (id === null) return { status: "skipped" };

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

/** Every enabled automation's occasions due today. The timer runs each one separately. */
export async function dueOccasions(db: SupabaseClient, today = todayIn()) {
  const { data } = await db.from("automations").select("*").eq("enabled", true);
  return ((data ?? []) as Automation[]).flatMap((automation) =>
    occasionsDue(automation, today).map((occasion) => ({ automation, occasion })),
  );
}
