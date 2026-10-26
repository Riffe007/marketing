import type { SupabaseClient } from "@supabase/supabase-js";
import { VIDEO_SECONDS, VIDEO_SIZES, type MediaItem } from "@/lib/media";
import { resolveModel } from "@/lib/models";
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

  const resolved = await resolveModel(supabase, options.modelId ?? null, "video");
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
