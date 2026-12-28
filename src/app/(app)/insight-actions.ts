"use server";

import { revalidatePath } from "next/cache";
import { requireProfile } from "@/lib/auth";
import { redirect } from "next/navigation";
import { can } from "@/lib/policy";
import { syncSalesforce } from "@/lib/salesforce";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * Removes a saved analysis. People may remove their own; admins may remove anyone's.
 * "activity.view" is the admin-only capability closest in meaning (looking after the team's
 * records). The database's own rule enforces the same thing, so this check only gives a clear answer.
 */
export async function deleteInsight(formData: FormData): Promise<void> {
  const { supabase, profile } = await requireProfile();
  const id = String(formData.get("id") ?? "");
  if (!id) return;

  let query = supabase.from("insight_reports").delete().eq("id", id);
  if (!can(profile, "activity.view")) query = query.eq("created_by", profile.id);
  const { error } = await query;
  if (error) console.error("Could not delete the analysis", error.message);
  revalidatePath("/insights");
}

/** Says which hub campaign a Salesforce campaign belongs to. The database lets only leaders do this. */
export async function linkSalesforceCampaign(formData: FormData): Promise<void> {
  const { supabase, profile } = await requireProfile();
  if (!can(profile, "integrations.approve")) return;
  const { error } = await supabase
    .from("salesforce_campaigns")
    .update({ campaign_id: String(formData.get("campaign") ?? "") || null, link_manual: true })
    .eq("id", String(formData.get("id") ?? ""));
  if (error) console.error("Could not link the Salesforce campaign", error.message);
  revalidatePath("/insights");
}

export async function refreshSalesforce(): Promise<void> {
  const { profile } = await requireProfile();
  if (!can(profile, "integrations.approve")) return;
  const client = createAdminClient();
  if (client) await syncSalesforce(client, true);
  revalidatePath("/insights");
  redirect("/insights");
}
