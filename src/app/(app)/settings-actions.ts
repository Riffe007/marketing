"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireProfile } from "@/lib/auth";
import { hubOrigin } from "@/lib/origin";
import { audit, can } from "@/lib/policy";
import { parseDomains } from "@/lib/settings";

const text = (formData: FormData, name: string) => String(formData.get(name) ?? "").trim();
const back = (kind: "error" | "ok", message: string): never => redirect(`/settings?${kind}=${encodeURIComponent(message)}`);

async function adminOnly() {
  const session = await requireProfile();
  if (!can(session.profile, "settings.manage")) back("error", "Only admins can change the hub settings.");
  return session;
}

/** "" → null (use the default); otherwise a whole number in range, or an error message. */
function limit(value: string, max: number): number | null | string {
  if (!value) return null;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 0 || n > max) return `Use a whole number from 0 to ${max.toLocaleString("en-US")}.`;
  return n;
}

export async function saveSettings(formData: FormData) {
  const { supabase, user } = await adminOnly();
  const domains = parseDomains(text(formData, "allowed_email_domains"));
  if (!domains) back("error", "List email domains such as savivets.org, separated by commas.");
  const requests = limit(text(formData, "ai_daily_request_limit"), 100000);
  const media = limit(text(formData, "ai_daily_media_limit"), 10000);
  if (typeof requests === "string") back("error", `AI requests per person: ${requests}`);
  if (typeof media === "string") back("error", `Images and videos per person: ${media}`);

  const { error } = await supabase
    .from("app_settings")
    .update({
      allowed_email_domains: domains,
      ai_daily_request_limit: requests,
      ai_daily_media_limit: media,
      personal_ai_keys: formData.get("personal_ai_keys") === "on",
      updated_at: new Date().toISOString(),
      updated_by: user.id,
    })
    .eq("id", true);
  if (error) back("error", `The settings could not be saved: ${error.message}`);
  void audit(supabase, { actorId: user.id, type: "settings.changed", detail: { domains, requests, media, personalAiKeys: formData.get("personal_ai_keys") === "on" } });
  revalidatePath("/settings");
  back("ok", "Settings saved. They apply straight away.");
}

export async function enableScheduler(formData: FormData) {
  const { supabase, user } = await adminOnly();
  const address = text(formData, "hub_url") || hubOrigin();
  const { error } = await supabase.rpc("scheduler_enable", { address });
  if (error) back("error", error.message);
  void audit(supabase, { actorId: user.id, type: "scheduler.enabled", detail: { address } });
  // Call it once now, so the status shows whether the hub answers.
  await supabase.rpc("scheduler_run_now");
  revalidatePath("/settings");
  back("ok", "The scheduler is on. It runs every 10 minutes; the first run has started.");
}

export async function disableScheduler() {
  const { supabase, user } = await adminOnly();
  const { error } = await supabase.rpc("scheduler_disable");
  if (error) back("error", error.message);
  void audit(supabase, { actorId: user.id, type: "scheduler.disabled", detail: {} });
  revalidatePath("/settings");
  back("ok", "The scheduler is off. Scheduled posts, automations and reminders will wait until it is on again.");
}

export async function runSchedulerNow() {
  const { supabase } = await adminOnly();
  const { error } = await supabase.rpc("scheduler_run_now");
  if (error) back("error", error.message);
  revalidatePath("/settings");
  back("ok", "Started a run. Reload in a minute to see how it went.");
}
