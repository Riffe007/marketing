"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireProfile } from "@/lib/auth";
import { CHANNEL_IDS } from "@/lib/channels";
import { chunkText, embed } from "@/lib/kb";
import { MEDIA_BUCKET } from "@/lib/media";
import { audit, can } from "@/lib/policy";

type Result = { error?: string; id?: string };

// Content ------------------------------------------------------------------

export async function createContent(input: {
  channel: string;
  title: string;
  body: string;
  topic?: string;
  tone?: string;
  audience?: string;
  campaignId?: string | null;
}): Promise<Result> {
  const { supabase } = await requireProfile();
  if (!CHANNEL_IDS.includes(input.channel)) return { error: "Unknown channel." };
  if (!input.body.trim()) return { error: "There is nothing to save yet." };

  const { data, error } = await supabase
    .from("content_items")
    .insert({
      channel: input.channel,
      title: input.title.trim().slice(0, 200) || "Untitled",
      body: input.body,
      topic: input.topic || null,
      tone: input.tone || null,
      audience: input.audience || null,
      campaign_id: input.campaignId || null,
    })
    .select("id")
    .single();
  if (error) return { error: error.message };

  revalidatePath("/library");
  return { id: data.id };
}

export async function updateContent(
  id: string,
  input: { title: string; body: string; scheduledFor: string | null },
): Promise<Result> {
  const { supabase } = await requireProfile();

  // Changing the words of approved content sends it back to draft (the database enforces this).
  const { data, error } = await supabase
    .from("content_items")
    .update({
      title: input.title.trim().slice(0, 200) || "Untitled",
      body: input.body,
      scheduled_for: input.scheduledFor,
      updated_at: new Date().toISOString(),
    })
    .eq("id", id)
    .select("id");
  if (error) return { error: error.message };
  if (!data.length) return { error: "You can only edit your own content." };

  revalidatePath("/", "layout");
  return { id };
}

const TRANSITIONS = {
  submit: { from: ["draft"], to: "in_review" },
  withdraw: { from: ["in_review"], to: "draft" },
  approve: { from: ["in_review", "draft"], to: "approved" },
  "request-changes": { from: ["in_review", "approved"], to: "draft" },
  posted: { from: ["approved"], to: "posted" },
} as const;

/** Moves content through the approval steps. The database refuses approval from anyone who is not an approver. */
export async function setContentStatus(
  id: string,
  intent: keyof typeof TRANSITIONS,
  note = "",
): Promise<Result> {
  const { supabase, user, profile } = await requireProfile();
  const step = TRANSITIONS[intent];
  if (!step) return { error: "Unknown step." };
  if ((intent === "approve" || intent === "request-changes") && !can(profile, "content.approve")) {
    return { error: "Only an approver can do that." };
  }

  const { data, error } = await supabase
    .from("content_items")
    .update({
      status: step.to,
      review_note: intent === "request-changes" ? note.trim().slice(0, 1000) || "Changes requested." : null,
      ...(intent === "posted" ? { posted_at: new Date().toISOString(), publish_result: "Marked as posted by hand." } : {}),
    })
    .eq("id", id)
    .in("status", step.from as readonly string[])
    .select("id, title");
  if (error) return { error: error.message };
  if (!data.length) return { error: "That is no longer possible; the item may have changed. Refresh and try again." };

  void audit(supabase, { actorId: user.id, type: `content.${intent}`, detail: { id, title: data[0].title, note } });
  revalidatePath("/", "layout");
  return { id };
}

export async function deleteContent(id: string) {
  const { supabase } = await requireProfile();
  await supabase.from("content_items").delete().eq("id", id);
  revalidatePath("/library");
  redirect("/library");
}

// Profile ------------------------------------------------------------------

export async function updateProfile(formData: FormData) {
  const { supabase, user } = await requireProfile();
  const field = (name: string) => String(formData.get(name) ?? "").trim() || null;

  const { error } = await supabase
    .from("profiles")
    .update({
      full_name: field("full_name"),
      title: field("title"),
      bio: field("bio"),
      signoff: field("signoff"),
    })
    .eq("id", user.id);

  revalidatePath("/", "layout");
  redirect(error ? `/profile?error=${encodeURIComponent(error.message)}` : "/profile?saved=1");
}

// Knowledge base -----------------------------------------------------------

export async function addKnowledge(formData: FormData) {
  const { supabase, profile } = await requireProfile();
  const fail = (message: string) => redirect(`/knowledge?error=${encodeURIComponent(message)}`);
  if (!can(profile, "knowledge.manage")) fail("Only admins can add to the knowledge base.");

  const file = formData.get("file");
  let text = String(formData.get("text") ?? "");
  let title = String(formData.get("title") ?? "").trim();

  if (file instanceof File && file.size > 0) {
    if (!/\.(txt|md|markdown|csv)$/i.test(file.name)) {
      fail("Upload a .txt or .md file, or paste the text instead.");
    }
    text = `${text}\n\n${await file.text()}`;
    title ||= file.name.replace(/\.[^.]+$/, "");
  }

  text = text.trim();
  if (!title) fail("Give the document a title.");
  if (text.length < 40) fail("Add some text or choose a file.");

  const chunks = chunkText(text);
  let vectors: number[][];
  try {
    vectors = await embed(supabase, chunks);
  } catch (error) {
    console.error("Embedding failed", error);
    return fail(error instanceof Error ? error.message : "Could not process the document.");
  }

  const { data: doc, error: docError } = await supabase
    .from("kb_documents")
    .insert({ title: title.slice(0, 200) })
    .select("id")
    .single();
  if (docError || !doc) return fail(docError?.message ?? "Could not save the document.");

  const { error: chunkError } = await supabase.from("kb_chunks").insert(
    chunks.map((content, i) => ({ document_id: doc.id, content, embedding: vectors[i] })),
  );
  if (chunkError) {
    await supabase.from("kb_documents").delete().eq("id", doc.id);
    fail(chunkError.message);
  }

  revalidatePath("/knowledge");
  redirect("/knowledge?added=1");
}

export async function deleteKnowledge(formData: FormData) {
  const { supabase } = await requireProfile();
  await supabase.from("kb_documents").delete().eq("id", String(formData.get("id")));
  revalidatePath("/knowledge");
}

// Images and videos ---------------------------------------------------------

export async function deleteMedia(formData: FormData) {
  const { supabase, user } = await requireProfile();
  const { data: item } = await supabase
    .from("media_items")
    .select("id, kind, storage_path")
    .eq("id", String(formData.get("id")))
    .eq("user_id", user.id)
    .maybeSingle();
  if (!item) return;
  if (item.storage_path) await supabase.storage.from(MEDIA_BUCKET).remove([item.storage_path]);
  await supabase.from("media_items").delete().eq("id", item.id);
  revalidatePath(item.kind === "image" ? "/images" : "/video");
}
