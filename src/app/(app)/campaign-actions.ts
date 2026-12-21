"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireProfile } from "@/lib/auth";
import { CHANNEL_IDS } from "@/lib/channels";
import { TARGET_LABELS, type TargetMetric } from "@/lib/monitoring";
import { audit, can } from "@/lib/policy";
import { publishDue } from "@/lib/publisher";
import { createAdminClient } from "@/lib/supabase/admin";
import { setContentStatus } from "./actions";

const text = (formData: FormData, name: string) => String(formData.get(name) ?? "").trim();
const back = (path: string, kind: "error" | "ok", message: string) =>
  redirect(`${path}${path.includes("?") ? "&" : "?"}${kind}=${encodeURIComponent(message)}`);

/**
 * Reads and checks the campaign fields shared by the create and edit forms. Sends the person
 * back to `path` with a plain explanation when something does not add up.
 */
function readCampaignFields(formData: FormData, path: string) {
  const name = text(formData, "name").slice(0, 120);
  if (!name) back(path, "error", "Give the campaign a name.");
  const start = text(formData, "start_date") || null;
  const end = text(formData, "end_date") || null;
  if (start && end && end < start) back(path, "error", "The end date is before the start date.");

  // What success looks like: a measure and a number, both or neither.
  const metricRaw = text(formData, "target_metric");
  const targetRaw = text(formData, "target_value").replace(/[,\s]/g, "");
  const targetMetric = metricRaw ? (metricRaw as TargetMetric) : null;
  if (targetMetric && !Object.hasOwn(TARGET_LABELS, targetMetric)) back(path, "error", "Choose what the target counts from the list.");
  if (targetMetric && !targetRaw) {
    back(path, "error", `Add the number of ${TARGET_LABELS[targetMetric].toLowerCase()} you are aiming for, or set the target to "No target".`);
  }
  if (!targetMetric && targetRaw) back(path, "error", "Choose what the target number counts (people reached, clicks, sign-ups…).");
  let targetValue: number | null = null;
  if (targetRaw) {
    targetValue = Number(targetRaw);
    if (!/^\d+$/.test(targetRaw) || !Number.isSafeInteger(targetValue) || targetValue < 1 || targetValue > 2_000_000_000) {
      back(path, "error", "The target should be a whole number above zero, like 500.");
    }
  }

  // Budget is optional; people often type "$1,500".
  const budgetRaw = text(formData, "budget").replace(/[$,\s]/g, "");
  let budget: number | null = null;
  if (budgetRaw) {
    budget = Number(budgetRaw);
    if (!Number.isFinite(budget) || budget < 0 || budget >= 100_000_000) {
      back(path, "error", "The budget should be an amount in dollars, like 1500, or left empty.");
    }
    budget = Math.round(budget * 100) / 100;
  }

  return {
    name,
    goal: text(formData, "goal").slice(0, 1000) || null,
    audience: text(formData, "audience").slice(0, 300) || null,
    key_message: text(formData, "key_message").slice(0, 1000) || null,
    channels: formData.getAll("channels").map(String).filter((c) => CHANNEL_IDS.includes(c)),
    start_date: start,
    end_date: end,
    target_metric: targetMetric,
    target_value: targetMetric ? targetValue : null,
    budget,
  };
}

export async function createCampaign(formData: FormData) {
  const { supabase, user } = await requireProfile();
  const fields = readCampaignFields(formData, "/campaigns");

  const { data, error } = await supabase.from("campaigns").insert(fields).select("id").single();
  if (error || !data) return back("/campaigns", "error", error?.message ?? "Could not create the campaign.");

  void audit(supabase, { actorId: user.id, type: "campaign.created", detail: { name: fields.name } });
  revalidatePath("/campaigns");
  redirect(`/campaigns/${data.id}`);
}

export async function updateCampaign(formData: FormData) {
  const { supabase, profile } = await requireProfile();
  const id = text(formData, "id");
  const intent = text(formData, "intent");

  const { data: campaign } = await supabase.from("campaigns").select("owner_id").eq("id", id).maybeSingle();
  if (!campaign) return back("/campaigns", "error", "That campaign no longer exists.");
  // The database would quietly ignore the change, so say why up front.
  if (!can(profile, "campaigns.edit", { ownerId: campaign.owner_id })) {
    return back(`/campaigns/${id}`, "error", "Only the person who made this campaign, or an admin, can change it.");
  }

  if (intent === "delete") {
    // .select() returns the deleted rows, so a change the database refused shows as an error.
    const { data, error } = await supabase.from("campaigns").delete().eq("id", id).select("id");
    if (error || !data?.length) return back(`/campaigns/${id}`, "error", error?.message ?? "The campaign could not be deleted.");
    revalidatePath("/campaigns");
    redirect("/campaigns");
  }
  if (intent === "save") {
    const fields = readCampaignFields(formData, `/campaigns/${id}`);
    const { data, error } = await supabase.from("campaigns").update(fields).eq("id", id).select("id");
    if (error || !data?.length) return back(`/campaigns/${id}`, "error", error?.message ?? "The campaign could not be saved.");
    revalidatePath("/campaigns");
    revalidatePath(`/campaigns/${id}`);
    back(`/campaigns/${id}`, "ok", "Campaign saved.");
  }
  if (["planning", "active", "done"].includes(intent)) {
    const { data, error } = await supabase.from("campaigns").update({ status: intent }).eq("id", id).select("id");
    if (error || !data?.length) return back(`/campaigns/${id}`, "error", error?.message ?? "The campaign could not be updated.");
  }
  revalidatePath("/campaigns");
  revalidatePath(`/campaigns/${id}`);
}

/** Sends every draft the person owns in a campaign for approval at once. */
export async function submitCampaignDrafts(formData: FormData) {
  const { supabase, user } = await requireProfile();
  const id = text(formData, "id");
  const { data } = await supabase
    .from("content_items")
    .update({ status: "in_review", review_note: null })
    .eq("campaign_id", id)
    .eq("user_id", user.id)
    .eq("status", "draft")
    .select("id");
  revalidatePath("/", "layout");
  back(`/campaigns/${id}`, "ok", `${data?.length ?? 0} piece(s) sent for approval.`);
}

/** Form wrapper used by the approvals inbox. */
export async function reviewContent(formData: FormData) {
  const intent = text(formData, "intent") as "approve" | "request-changes";
  const result = await setContentStatus(
    text(formData, "id"),
    intent,
    text(formData, "note"),
    Number(text(formData, "revision")) || undefined,
  );
  back("/approvals", result.error ? "error" : "ok", result.error ?? (intent === "approve" ? "Approved." : "Sent back with your note."));
}

/** Lets an approver run the scheduler now instead of waiting for its next run. */
export async function publishNow() {
  const { supabase, user, profile } = await requireProfile();
  if (!can(profile, "content.approve")) back("/calendar", "error", "Only an approver can do that.");
  const client = createAdminClient();
  if (!client) return back("/calendar", "error", "The server is missing its service key.");

  const summary = await publishDue(client);
  void audit(supabase, { actorId: user.id, type: "publish.run", detail: summary });
  revalidatePath("/", "layout");
  back(
    "/calendar",
    summary.reason || summary.failed ? "error" : "ok",
    summary.reason ??
      (summary.due === 0
        ? "Nothing approved is due yet."
        : `${summary.sent} sent${summary.failed ? `, ${summary.failed} failed${summary.gaveUp ? ` (${summary.gaveUp} after their last attempt; reschedule them to try again)` : " and will be retried"}` : ""}.`),
  );
}
