import type { SupabaseClient } from "@supabase/supabase-js";
import { ProviderError, aiProblem } from "@/lib/ai/errors";
import { VIDEO_SECONDS, VIDEO_SIZES, storeFile, MEDIA_BUCKET, type MediaItem } from "@/lib/media";
import { listModels, pickModel } from "@/lib/models";
import { audit, keepAlive, recordUsage } from "@/lib/policy";
import { createAdminClient } from "@/lib/supabase/admin";

const GOOGLE = "https://generativelanguage.googleapis.com/v1beta";
/** Inside the 300 seconds a server request may take, with time left to save the file. */
const TIME_LIMIT_MS = 270_000;
/** Longer than any request can run, so a video still unfinished then was cut off. */
const STUCK_MS = 10 * 60 * 1000;

/** Whether an admin has connected a video model. Until then the Video screen and tool stay hidden. */
export async function videoReady(supabase: SupabaseClient): Promise<boolean> {
  return (await listModels(supabase, true, "video")).some((m) => m.llm_providers?.preset === "google");
}

type Options = { prompt: string; size?: string; seconds?: string; modelId?: string | null; reference?: File | null };

/**
 * Starts a video and returns at once. Google answers only when the video is finished, so the
 * work carries on after the response; the Video screen shows it when it is done.
 */
export async function startVideo(supabase: SupabaseClient, userId: string, options: Options): Promise<MediaItem> {
  const prompt = options.prompt.trim().slice(0, 4000);
  if (!prompt) throw new Error("Describe the video you want.");
  const size = VIDEO_SIZES.find((s) => s.id === options.size)?.id ?? "1280x720";
  const seconds = VIDEO_SECONDS.find((s) => s === options.seconds) ?? "8";

  const { row, apiKey } = await pickModel(supabase, options.modelId ?? null, "video");
  if (row.llm_providers.preset !== "google") {
    throw new Error(`${row.label} cannot make videos here. An admin can connect Google under AI models.`);
  }
  const image = options.reference
    ? { data: Buffer.from(await options.reference.arrayBuffer()).toString("base64"), mime_type: options.reference.type }
    : null;
  const { data, error } = await supabase
    .from("media_items")
    .insert({ kind: "video", prompt, model_label: row.label, model_ref: row.id, status: "processing" })
    .select("*")
    .single();
  if (error) throw new Error(error.message);
  const item = data as MediaItem;

  void recordUsage(supabase, { userId, feature: "video", model: row.model_id, inputChars: prompt.length, units: Number(seconds) });
  void audit(supabase, {
    actorId: userId,
    type: "video.started",
    detail: { model: row.model_id, size, seconds, fromImage: Boolean(image), prompt },
  });
  void keepAlive(finishVideo(createAdminClient() ?? supabase, item, () => makeVideo(apiKey, row.model_id, { prompt, size, seconds, image })));
  return item;
}

/** Waits for the video, then saves it or says why there is none. */
export async function finishVideo(db: SupabaseClient, item: MediaItem, make: () => Promise<ArrayBuffer | Buffer>): Promise<void> {
  let changes: Partial<MediaItem>;
  const path = `${item.user_id}/${item.id}.mp4`;
  try {
    await storeFile(db, path, await make(), "video/mp4");
    changes = { status: "ready", storage_path: path };
  } catch (error) {
    console.error("[video] failed", error);
    changes = { status: "failed", error: videoProblem(error) };
  }
  const { data } = await db.from("media_items").update(changes).eq("id", item.id).select("id");
  // Deleted while it was being made.
  if (!data?.length && changes.storage_path) await db.storage.from(MEDIA_BUCKET).remove([path]);
}

function videoProblem(error: unknown): string {
  if (error instanceof ProviderError) {
    if (error.code === "no_video") return error.message;
    if (error.status === 429) return "Google has reached its limit for this account, or billing is not turned on. An admin can check billing in Google AI Studio.";
    if (error.status === 400) return "Google did not accept this request. Change the description or the image and try again.";
  }
  if (error instanceof Error && error.name === "TimeoutError") return "The video took too long to make. Try a shorter one.";
  return aiProblem(error) ?? "The video could not be made. Try again.";
}

type Interaction = {
  status?: string;
  steps?: { type?: string; content?: { type?: string; data?: string; uri?: string }[] }[];
};

/** Asks Google for one video and returns its file. */
export async function makeVideo(
  apiKey: string,
  model: string,
  { prompt, size, seconds, image }: { prompt: string; size: string; seconds: string; image: { data: string; mime_type: string } | null },
  pause = 5000,
): Promise<ArrayBuffer | Buffer> {
  const signal = AbortSignal.timeout(TIME_LIMIT_MS);
  const headers = { "x-goog-api-key": apiKey, "Api-Revision": "2026-05-20" };
  const call = async (url: string, init: RequestInit = {}) => {
    const res = await fetch(url, { ...init, headers: { ...headers, ...init.headers }, signal });
    if (res.ok) return res;
    const body = (await res.json().catch(() => null)) as { error?: { message?: string; status?: string } } | null;
    throw new ProviderError(body?.error?.message ?? `Google returned ${res.status}.`, body?.error?.status, res.status);
  };

  const res = await call(`${GOOGLE}/interactions`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      model,
      input: image ? [{ type: "image", ...image }, { type: "text", text: prompt }] : prompt,
      // Larger videos do not fit in the reply, so Google keeps the file and it is fetched below.
      response_format: { type: "video", aspect_ratio: size === "720x1280" ? "9:16" : "16:9", resolution: "720p", duration: `${seconds}s`, delivery: "uri" },
      ...(image ? { generation_config: { video_config: { task: "image_to_video" } } } : {}),
    }),
  });
  const made = (await res.json()) as Interaction;
  const video = made.steps?.filter((s) => s.type === "model_output").flatMap((s) => s.content ?? []).find((c) => c.type === "video");
  if (video?.data) return Buffer.from(video.data, "base64");
  const file = video?.uri?.match(/files\/([\w-]+)/)?.[1];
  if (!file) throw new ProviderError("Google did not make this video, often because of its safety rules. Change the description and try again.", "no_video");
  for (;;) {
    const { state } = (await (await call(`${GOOGLE}/files/${file}`)).json()) as { state?: string };
    if (state === "ACTIVE") break;
    if (state === "FAILED") throw new ProviderError("Google could not finish this video. Try again.", "no_video");
    signal.throwIfAborted();
    await new Promise((resolve) => setTimeout(resolve, pause));
  }
  return (await call(`${GOOGLE}/files/${file}:download?alt=media`)).arrayBuffer();
}

/** Marks videos whose making was cut off as failed, so nobody waits for ever. `db` is the service-role client. */
export async function finishStuckVideos(db: SupabaseClient): Promise<number> {
  const { data } = await db
    .from("media_items")
    .update({ status: "failed", error: "The video was not finished. Try again." })
    .eq("kind", "video")
    .eq("status", "processing")
    .lt("created_at", new Date(Date.now() - STUCK_MS).toISOString())
    .select("id");
  return data?.length ?? 0;
}
