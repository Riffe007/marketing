"use server";

import { aiProblem } from "@/lib/ai/errors";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { after } from "next/server";
import { requireProfile } from "@/lib/auth";
import { CHANNEL_IDS } from "@/lib/channels";
import { createDoc, readDoc } from "@/lib/google";
import { chunkText, embed } from "@/lib/kb";
import { processGraphBacklog, pruneOrphans } from "@/lib/knowledge/extract";
import { MEDIA_BUCKET } from "@/lib/media";
import { audit, can, reviewOutgoingText } from "@/lib/policy";
import { createAdminClient } from "@/lib/supabase/admin";
import { readWebPage } from "@/lib/web-page";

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
  input: { title: string; body: string; scheduledFor: string | null; listId?: string | null },
): Promise<Result> {
  const { supabase } = await requireProfile();

  // Changing the words of approved content sends it back to draft (the database enforces this).
  const { data, error } = await supabase
    .from("content_items")
    .update({
      title: input.title.trim().slice(0, 200) || "Untitled",
      body: input.body,
      scheduled_for: input.scheduledFor,
      ...(input.listId !== undefined ? { list_id: input.listId || null } : {}),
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

/** Square-bracket placeholders the AI leaves for the author, such as [event date], but not [links](https://…). */
const PLACEHOLDER = /\[(?!\d+\])[^\[\]\n]{2,60}\](?!\(https?:)/;

/**
 * Moves content through the approval steps. The database refuses approval from anyone who is
 * not an approver. `reviewed` is the revision the approver was shown: if the piece has changed
 * since, nothing is approved and they are asked to look again.
 */
export async function setContentStatus(
  id: string,
  intent: keyof typeof TRANSITIONS,
  note = "",
  reviewed?: number,
): Promise<Result> {
  const { supabase, user, profile } = await requireProfile();
  const step = TRANSITIONS[intent];
  if (!step) return { error: "Unknown step." };
  if ((intent === "approve" || intent === "request-changes") && !can(profile, "content.approve")) {
    return { error: "Only an approver can do that." };
  }

  if (intent === "approve") {
    const { data: current } = await supabase.from("content_items").select("title, body, revision").eq("id", id).maybeSingle();
    if (!current) return { error: "That piece no longer exists." };
    if (reviewed !== undefined && current.revision !== reviewed) {
      return { error: "This piece has changed since you opened it. Read the latest version, then approve it." };
    }
    const placeholder = `${current.title}\n${current.body}`.match(PLACEHOLDER);
    if (placeholder) {
      return {
        error: `It still has a placeholder to fill in: ${placeholder[0]}. Fill it in, or send it back to the author.`,
      };
    }
  }

  let update = supabase
    .from("content_items")
    .update({
      status: step.to,
      review_note: intent === "request-changes" ? note.trim().slice(0, 1000) || "Changes requested." : null,
      ...(intent === "posted" ? { posted_at: new Date().toISOString(), publish_result: "Marked as posted by hand." } : {}),
    })
    .eq("id", id)
    .in("status", step.from as readonly string[]);
  if (intent === "approve" && reviewed !== undefined) update = update.eq("revision", reviewed);
  const { data, error } = await update.select("id, title");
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

type Supabase = Awaited<ReturnType<typeof requireProfile>>["supabase"];

/**
 * After the response, with the server's client: tidies entities nothing refers to any more
 * (when documents were removed or replaced) and starts reading new documents into the
 * knowledge graph. Called once per action, not per document; the scheduler picks up the rest,
 * and claiming makes overlapping runs safe.
 */
function updateGraphLater({ read, prune }: { read: boolean; prune: boolean }) {
  after(async () => {
    const admin = createAdminClient();
    if (!admin) return;
    if (prune) await pruneOrphans(admin);
    if (read) {
      const result = await processGraphBacklog(admin, { maxDocuments: 1, deadline: Date.now() + 240_000 });
      if (result.reason) console.info("[graph] not read yet:", result.reason);
    }
  });
}

/** Splits, embeds and stores one document. Returns an error message, or null when it was stored. */
async function storeDocument(supabase: Supabase, title: string, text: string): Promise<string | null> {
  // Documents are sent to the AI provider to be indexed, so the personal-data rules apply.
  const { profile } = await requireProfile();
  const review = reviewOutgoingText(`${title}\n${text}`, profile);
  if (review.blocked) return review.blocked;
  const chunks = chunkText(text);
  let vectors: number[][];
  try {
    vectors = await embed(supabase, chunks);
  } catch (error) {
    console.error("Embedding failed", error);
    return aiProblem(error, profile.role === "admin") ?? (error instanceof Error ? error.message : "Could not process the document.");
  }

  const { data: doc, error: docError } = await supabase
    .from("kb_documents")
    .insert({ title: title.slice(0, 200) })
    .select("id")
    .single();
  if (docError || !doc) return docError?.message ?? "Could not save the document.";

  const { error: chunkError } = await supabase.from("kb_chunks").insert(
    chunks.map((content, i) => ({ document_id: doc.id, content, embedding: vectors[i] })),
  );
  if (chunkError) {
    await supabase.from("kb_documents").delete().eq("id", doc.id);
    return chunkError.message;
  }
  return null;
}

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

  const problem = await storeDocument(supabase, title, text);
  if (problem) fail(problem);
  updateGraphLater({ read: true, prune: false });

  revalidatePath("/knowledge");
  redirect("/knowledge?added=1");
}

/**
 * Imports public web pages, one per line. A page imported before is replaced, so importing
 * again keeps the knowledge base in step with the website.
 */
export async function importWebPages(formData: FormData) {
  const { supabase, profile, user } = await requireProfile();
  const fail = (message: string) => redirect(`/knowledge?error=${encodeURIComponent(message)}`);
  if (!can(profile, "knowledge.manage")) fail("Only admins can add to the knowledge base.");

  const addresses = [...new Set(String(formData.get("urls") ?? "").split(/\s+/).map((u) => u.trim()).filter(Boolean))];
  if (!addresses.length) fail("Add at least one web address.");
  if (addresses.length > 20) fail("Import up to 20 pages at a time.");

  const done: string[] = [];
  const failed: string[] = [];
  // One at a time, so a site is not hit with many requests at once.
  for (const address of addresses) {
    try {
      const page = await readWebPage(address);
      if (page.text.length < 80) throw new Error("it has almost no text");
      const url = new URL(address);
      const title = `${page.title || url.pathname} (${url.hostname}${url.pathname.replace(/\/$/, "")})`.slice(0, 200);
      await supabase.from("kb_documents").delete().eq("title", title);
      const problem = await storeDocument(supabase, title, `Source: ${address}\nImported: ${new Date().toISOString().slice(0, 10)}\n\n${page.text}`);
      if (problem) throw new Error(problem);
      done.push(address);
    } catch (error) {
      failed.push(`${address} (${error instanceof Error ? error.message : "could not be read"})`);
    }
  }
  void audit(supabase, { actorId: user.id, type: "knowledge.imported", detail: { done, failed } });
  // Re-imported pages replaced their old documents, whose entities may now be orphaned.
  updateGraphLater({ read: done.length > 0, prune: true });

  revalidatePath("/knowledge");
  if (failed.length) {
    fail(`Imported ${done.length} of ${addresses.length}. Not imported: ${failed.join("; ")}`);
  }
  redirect("/knowledge?added=1");
}

/** Copies Google Docs into Knowledge. Adding one again replaces the earlier copy. */
export async function importGoogleDocs(formData: FormData) {
  const { supabase, profile, user } = await requireProfile();
  const fail = (message: string) => redirect(`/knowledge?error=${encodeURIComponent(message)}`);
  if (!can(profile, "knowledge.manage")) fail("Only admins can add to the knowledge base.");
  const links = [...new Set(String(formData.get("links") ?? "").split(/\s+/).filter(Boolean))];
  if (!links.length) fail("Paste the address of a Google Doc.");
  if (links.length > 10) fail("Add up to 10 Google Docs at a time.");

  const failed: string[] = [];
  for (const link of links) {
    try {
      const doc = await readDoc(link);
      if (doc.text.length < 40) throw new Error("it has almost no text");
      const title = `${doc.title} (Google Doc)`.slice(0, 200);
      await supabase.from("kb_documents").delete().eq("title", title);
      const problem = await storeDocument(supabase, title, `Source: ${link}\nImported: ${new Date().toISOString().slice(0, 10)}\n\n${doc.text}`);
      if (problem) throw new Error(problem);
    } catch (error) {
      failed.push(`${link.slice(0, 80)} (${error instanceof Error ? error.message : "could not be read"})`);
    }
  }
  void audit(supabase, { actorId: user.id, type: "knowledge.imported", detail: { from: "Google Docs", done: links.length - failed.length, failed } });
  updateGraphLater({ read: failed.length < links.length, prune: true });
  revalidatePath("/knowledge");
  if (failed.length) fail(`Added ${links.length - failed.length} of ${links.length}. Not added: ${failed.join("; ")}`);
  redirect("/knowledge?added=1");
}

/** Saves a piece as a new Google Doc that the person asking can edit. */
export async function saveToGoogleDocs(id: string): Promise<{ error?: string; url?: string; note?: string }> {
  const { supabase, user } = await requireProfile();
  const { data: piece } = await supabase.from("content_items").select("title, body").eq("id", id).maybeSingle();
  if (!piece || !user.email) return { error: "That piece could not be read." };
  try {
    const { url, shared } = await createDoc(piece.title, piece.body, user.email);
    void audit(supabase, { actorId: user.id, type: "content.saved_to_docs", detail: { id } });
    return { url, note: shared ? undefined : `${user.email} has no Google account, so ask whoever looks after SAVI's Google account to share it with you.` };
  } catch (error) {
    return { error: error instanceof Error ? error.message : "The Google Doc could not be made." };
  }
}

export async function deleteKnowledge(formData: FormData) {
  const { supabase, profile } = await requireProfile();
  if (!can(profile, "knowledge.manage")) {
    redirect(`/knowledge?error=${encodeURIComponent("Only admins can remove knowledge.")}`);
  }
  const { error } = await supabase.from("kb_documents").delete().eq("id", String(formData.get("id")));
  // Its facts and mentions went with it; extracted entities left with nothing are removed.
  if (!error) updateGraphLater({ read: false, prune: true });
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
