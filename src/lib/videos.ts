import type { SupabaseClient } from "@supabase/supabase-js";
import { VIDEO_SECONDS, VIDEO_SIZES, storeFile, type MediaItem } from "@/lib/media";
import { resolveModel, resolveModelById } from "@/lib/models";
import { audit, recordUsage } from "@/lib/policy";

export type VideoSize = (typeof VIDEO_SIZES)[number]["id"];
export type VideoSeconds = (typeof VIDEO_SECONDS)[number];

/**
 * Starts a video with the hub's video model. Videos take minutes, so this only
 * starts the job; the Video screen finishes it. Used by that screen and the chat.
 */
export async function startVideo(
  supabase: SupabaseClient,
  userId: string,
  options: { prompt: string; size?: string; seconds?: string; modelId?: string | null; reference?: File | null },
): Promise<MediaItem> {
  const prompt = options.prompt.trim().slice(0, 4000);
  if (!prompt) throw new Error("Describe the video you want.");
  const size = VIDEO_SIZES.find((s) => s.id === options.size)?.id ?? "1280x720";
  const seconds = VIDEO_SECONDS.find((s) => s === options.seconds) ?? "4";

  const resolved = await resolveModel(supabase, options.modelId ?? null, "video", userId);
  const job = await resolved.client.videos.create({
    model: resolved.model,
    prompt,
    size,
    seconds,
    ...(options.reference ? { input_reference: options.reference } : {}),
  });
  const { data: item, error } = await supabase
    .from("media_items")
    .insert({
      kind: "video",
      prompt,
      model_label: resolved.label,
      model_ref: resolved.id,
      status: "processing",
      job_id: job.id,
    })
    .select("*")
    .single();
  if (error) throw new Error(error.message);

  void recordUsage(supabase, { userId, feature: "video", model: resolved.model, inputChars: prompt.length, units: Number(seconds) });
  void audit(supabase, {
    actorId: userId,
    type: "video.started",
    detail: { model: resolved.model, size, seconds, fromImage: Boolean(options.reference), prompt },
  });
  return item as MediaItem;
}

export type VideoCheck = { item: MediaItem; progress: number; warning?: string };

/**
 * Asks the provider how a video is getting on, and saves the file once it is finished. Used by
 * the Video screen while someone watches, and by the scheduler for videos nobody waited for.
 * A failed check is not a failed video: the item stays "processing" and is asked about again.
 */
export async function checkVideo(db: SupabaseClient, item: MediaItem): Promise<VideoCheck> {
  if (item.status !== "processing" || !item.job_id) return { item, progress: 100 };
  const finish = async (changes: Partial<MediaItem>) => {
    const { data: updated } = await db.from("media_items").update(changes).eq("id", item.id).select("*").single();
    return { item: (updated ?? { ...item, ...changes }) as MediaItem, progress: 100 };
  };
  try {
    // Finish with the account the video was started on.
    const { client } = item.model_ref
      ? await resolveModelById(db, item.model_ref)
      : await resolveModel(db, null, "video", item.user_id);
    const job = await client.videos.retrieve(item.job_id);
    if (job.status === "failed") {
      return finish({ status: "failed", error: job.error?.message ?? "The model could not make this video." });
    }
    if (job.status !== "completed") return { item, progress: job.progress ?? 0 };

    const file = await client.videos.downloadContent(item.job_id);
    const path = `${item.user_id}/${item.id}.mp4`;
    await storeFile(db, path, await file.arrayBuffer(), "video/mp4");
    return finish({ status: "ready", storage_path: path });
  } catch (error) {
    console.error("Video status check failed", error);
    // Videos the provider has long forgotten are marked failed rather than asked about for ever.
    if (Date.now() - new Date(item.created_at).getTime() > 24 * 60 * 60 * 1000) {
      return finish({ status: "failed", error: "The video could not be collected from the provider." });
    }
    return { item, progress: 0, warning: "Could not check on the video. It will be checked again." };
  }
}

/** Finishes videos still marked as being made after five minutes. `db` is the service-role client. */
export async function finishStuckVideos(db: SupabaseClient): Promise<number> {
  const { data } = await db
    .from("media_items")
    .select("*")
    .eq("kind", "video")
    .eq("status", "processing")
    .lt("created_at", new Date(Date.now() - 5 * 60 * 1000).toISOString())
    .order("created_at")
    .limit(10);
  let finished = 0;
  for (const item of (data ?? []) as MediaItem[]) {
    const result = await checkVideo(db, item);
    if (result.item.status !== "processing") finished++;
  }
  return finished;
}
