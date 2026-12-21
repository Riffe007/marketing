"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireProfile } from "@/lib/auth";
import { audit, can } from "@/lib/policy";
import { slugify } from "@/lib/sites";

const text = (formData: FormData, name: string) => String(formData.get(name) ?? "").trim();
const back = (path: string, kind: "error" | "ok", message: string) =>
  redirect(`${path}?${kind}=${encodeURIComponent(message)}`);

type Result = { error?: string; status?: string; revision?: number };

export async function createSite(formData: FormData) {
  const { supabase, user } = await requireProfile();
  const name = text(formData, "name").slice(0, 100);
  const brief = text(formData, "brief").slice(0, 4000);
  if (!name) back("/sites", "error", "Give the page a name.");
  if (brief.length < 10) back("/sites", "error", "Describe the page you want in a sentence or two.");

  // The slug becomes the public address, so make it unique with a short suffix if taken.
  let slug = slugify(text(formData, "slug") || name) || "page";
  if (slug.length < 2) slug = `page-${slug}`;
  const { data: clash } = await supabase.from("sites").select("id").eq("slug", slug).maybeSingle();
  if (clash) slug = `${slug}-${Math.random().toString(36).slice(2, 6)}`;

  const { data, error } = await supabase
    .from("sites")
    .insert({ name, slug, brief, campaign_id: text(formData, "campaign_id") || null })
    .select("id")
    .single();
  if (error || !data) return back("/sites", "error", error?.message ?? "Could not create the page.");

  void audit(supabase, { actorId: user.id, type: "site.created", detail: { name, slug } });
  redirect(`/sites/${data.id}`);
}

/** Saves the working copy. The public version only changes when an approver publishes. */
export async function saveSite(id: string, html: string): Promise<Result> {
  const { supabase } = await requireProfile();
  if (html.length > 400_000) return { error: "The page is too large to save." };
  const { data, error } = await supabase
    .from("sites")
    .update({ html, updated_at: new Date().toISOString() })
    .eq("id", id)
    .select("status, revision");
  if (error) return { error: error.message };
  if (!data.length) return { error: "You can only edit pages you created." };
  return { status: data[0].status, revision: data[0].revision };
}

/** Owner asks for the current working copy to go public. */
export async function submitSite(id: string): Promise<Result> {
  const { supabase, user } = await requireProfile();
  const { data, error } = await supabase
    .from("sites")
    .update({ status: "in_review", review_note: null })
    .eq("id", id)
    .eq("owner_id", user.id)
    .select("name");
  if (error) return { error: error.message };
  if (!data.length) return { error: "Only the page's creator can send it for approval." };
  void audit(supabase, { actorId: user.id, type: "site.submitted", detail: { id, name: data[0].name } });
  revalidatePath("/", "layout");
  return { status: "in_review" };
}

async function review(id: string, intent: string, note: string, reviewed?: number): Promise<Result> {
  const { supabase, user, profile } = await requireProfile();
  if (!can(profile, "content.approve")) return { error: "Only an approver can do that." };

  if (intent === "approve") {
    // Publishes exactly the working copy the approver looked at: if it changed since (a new
    // revision), nothing is published and they are asked to look again.
    const { data: site } = await supabase.from("sites").select("html, name, revision").eq("id", id).maybeSingle();
    if (!site?.html) return { error: "There is no page to publish yet." };
    if (reviewed === undefined || site.revision !== reviewed) return { error: CHANGED };
    const { data: done, error } = await supabase
      .from("sites")
      .update({ published_html: site.html, status: "published", review_note: null })
      .eq("id", id)
      .eq("revision", site.revision)
      .select("id");
    if (error) return { error: error.message };
    if (!done?.length) return { error: CHANGED };
    void audit(supabase, { actorId: user.id, type: "site.published", detail: { id, name: site.name } });
  } else if (intent === "unpublish") {
    const { error } = await supabase.from("sites").update({ published_html: null, status: "draft" }).eq("id", id);
    if (error) return { error: error.message };
    void audit(supabase, { actorId: user.id, type: "site.unpublished", detail: { id } });
  } else {
    const { error } = await supabase
      .from("sites")
      .update({ status: "draft", review_note: note.slice(0, 1000) || "Changes requested." })
      .eq("id", id);
    if (error) return { error: error.message };
  }
  revalidatePath("/", "layout");
  return { status: intent === "approve" ? "published" : "draft" };
}

const CHANGED = "The page has changed since you opened it. Open it again and check the latest version before publishing.";

/** `reviewed` is the revision the approver saw; required to publish. */
export async function publishSite(
  id: string,
  intent: "approve" | "unpublish" | "request-changes",
  note = "",
  reviewed?: number,
) {
  return review(id, intent, note, reviewed);
}

/** Form wrapper used by the approvals inbox. */
export async function reviewSite(formData: FormData) {
  const intent = text(formData, "intent");
  const result = await review(text(formData, "id"), intent, text(formData, "note"), Number(text(formData, "revision")) || undefined);
  back("/approvals", result.error ? "error" : "ok", result.error ?? (intent === "approve" ? "Published." : "Sent back with your note."));
}

export async function deleteSite(formData: FormData) {
  const { supabase } = await requireProfile();
  await supabase.from("sites").delete().eq("id", text(formData, "id"));
  revalidatePath("/sites");
  redirect("/sites");
}
