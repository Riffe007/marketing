"use server";

import { randomBytes } from "node:crypto";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireProfile } from "@/lib/auth";
import { runAutomation, todayIn, type Automation } from "@/lib/automations";
import { CHANNEL_IDS } from "@/lib/channels";
import { audit, can } from "@/lib/policy";
import { deleteSecret, secretsAvailable, setSecret } from "@/lib/secrets";
import { createAdminClient } from "@/lib/supabase/admin";

const text = (formData: FormData, name: string) => String(formData.get(name) ?? "").trim();
const whole = (formData: FormData, name: string, fallback: number, min: number, max: number) => {
  const n = Math.round(Number(text(formData, name)));
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
};
const back = (kind: "error" | "ok", message: string) => redirect(`/automations?${kind}=${encodeURIComponent(message)}`);

async function requireManager() {
  const session = await requireProfile();
  if (!can(session.profile, "automations.manage")) back("error", "Only admins can set up automations.");
  return session;
}

const automationSecret = (id: string) => `automation:${id}`;

export async function createAutomation(formData: FormData) {
  const { supabase, user } = await requireManager();
  const name = text(formData, "name").slice(0, 100);
  const trigger = text(formData, "trigger_type");
  const campaignName = text(formData, "campaign_name").slice(0, 120);
  const channels = formData.getAll("channels").map(String).filter((c) => CHANNEL_IDS.includes(c));

  if (!name) back("error", "Give the automation a name.");
  if (!["weekly", "monthly", "observance", "webhook"].includes(trigger)) back("error", "Choose when it should run.");
  if (!campaignName) back("error", "Give the campaigns it creates a name.");
  if (!channels.length) back("error", "Choose at least one channel.");

  const { data, error } = await supabase
    .from("automations")
    .insert({
      name,
      trigger_type: trigger,
      trigger_config: {
        weekday: whole(formData, "weekday", 1, 0, 6),
        day: whole(formData, "day", 1, 1, 31),
        lead_days: whole(formData, "lead_days", 14, 1, 90),
        observances: formData.getAll("observances").map(String).filter(Boolean),
      },
      campaign_template: {
        name: campaignName,
        goal: text(formData, "goal").slice(0, 1000),
        audience: text(formData, "audience").slice(0, 300),
        key_message: text(formData, "key_message").slice(0, 1000),
        channels,
        start_in_days: whole(formData, "start_in_days", 0, 0, 60),
        length_days: whole(formData, "length_days", 14, 1, 90),
      },
      auto_submit: formData.get("auto_submit") === "on",
    })
    .select("id")
    .single();
  if (error || !data) return back("error", error?.message ?? "Could not save the automation.");

  void audit(supabase, { actorId: user.id, type: "automation.created", detail: { name, trigger } });
  revalidatePath("/automations");
  back("ok", `"${name}" is on. It will run on its own from now.`);
}

export async function updateAutomation(formData: FormData) {
  const { supabase, user } = await requireManager();
  const id = text(formData, "id");
  const intent = text(formData, "intent");
  const { data } = await supabase.from("automations").select("*").eq("id", id).maybeSingle();
  const automation = data as Automation | null;
  if (!automation) return back("error", "That automation no longer exists.");

  if (intent === "enable" || intent === "disable") {
    await supabase.from("automations").update({ enabled: intent === "enable" }).eq("id", id);
    void audit(supabase, { actorId: user.id, type: `automation.${intent}d`, detail: { name: automation.name } });
    revalidatePath("/automations");
    return back("ok", `"${automation.name}" is ${intent === "enable" ? "on" : "paused"}.`);
  }

  if (intent === "delete") {
    await supabase.from("automations").delete().eq("id", id);
    await deleteSecret(automationSecret(id));
    void audit(supabase, { actorId: user.id, type: "automation.deleted", detail: { name: automation.name } });
    revalidatePath("/automations");
    return back("ok", `"${automation.name}" was deleted. Campaigns it already created are kept.`);
  }

  if (intent === "run") {
    const db = createAdminClient();
    if (!db) return back("error", "The server is missing its service key.");
    // A one-off run, dated from today, that does not use up the next scheduled occasion.
    const today = todayIn();
    const length = Math.max(1, automation.campaign_template.length_days ?? 14);
    const start = new Date(new Date(`${today}T00:00:00Z`).getTime() + (automation.campaign_template.start_in_days ?? 0) * 86400000);
    const iso = (d: Date) => d.toISOString().slice(0, 10);
    const result = await runAutomation(db, automation, {
      key: `manual:${Date.now()}`,
      start: iso(start),
      end: iso(new Date(start.getTime() + (length - 1) * 86400000)),
      vars: {
        month: start.toLocaleString("en-US", { month: "long", timeZone: "UTC" }),
        year: String(start.getUTCFullYear()),
        date: start.toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" }),
        observance: "[observance]",
      },
    });
    revalidatePath("/", "layout");
    if (result.status === "done" && result.campaignId) redirect(`/campaigns/${result.campaignId}?ok=${encodeURIComponent(`Created by "${automation.name}" with ${result.pieces} pieces.`)}`);
    return back("error", result.error ?? "The run did not complete.");
  }
}

/** Creates the key a connected tool uses to start this automation. Shown once. */
export async function createAutomationKey(id: string): Promise<{ key?: string; error?: string }> {
  const { supabase, user, profile } = await requireProfile();
  if (!can(profile, "automations.manage")) return { error: "Only admins can do this." };
  if (!secretsAvailable()) return { error: "The server is missing its service key." };
  const key = `savi_auto_${randomBytes(24).toString("hex")}`;
  await setSecret(automationSecret(id), key);
  void audit(supabase, { actorId: user.id, type: "automation.key.created", detail: { id } });
  return { key };
}
