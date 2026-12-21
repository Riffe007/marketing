"use server";

import { revalidatePath } from "next/cache";
import { requireProfile } from "@/lib/auth";
import { can } from "@/lib/policy";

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
