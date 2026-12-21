import type { SupabaseClient } from "@supabase/supabase-js";
import { IMAGE_SIZES, storeFile, withUrl, type MediaItem, type MediaView } from "@/lib/media";
import { resolveModel } from "@/lib/models";
import { audit, recordUsage } from "@/lib/policy";
import { safeFetch } from "@/lib/safe-fetch";

export type ImageSize = (typeof IMAGE_SIZES)[number]["id"];

/**
 * Makes an image with the hub's image model, stores it in the person's media
 * and records the usage. Used by the Images screen and by the chat's tools.
 */
export async function generateImage(
  supabase: SupabaseClient,
  userId: string,
  options: { prompt: string; size?: ImageSize; modelId?: string | null; reference?: File | null },
): Promise<MediaView> {
  const prompt = options.prompt.trim().slice(0, 4000);
  if (!prompt) throw new Error("Describe the image you want.");
  const size = IMAGE_SIZES.find((s) => s.id === options.size)?.id ?? "1024x1024";

  const resolved = await resolveModel(supabase, options.modelId ?? null, "image", userId);
  const result = options.reference
    ? await resolved.client.images.edit({ model: resolved.model, prompt, image: options.reference, size })
    : await resolved.client.images.generate({ model: resolved.model, prompt, size });

  const output = result.data?.[0];
  let bytes: Buffer;
  if (output?.b64_json) {
    bytes = Buffer.from(output.b64_json, "base64");
  } else if (output?.url) {
    // The provider chooses this address, so it gets the same checks as any address typed in.
    const res = await safeFetch(output.url, { signal: AbortSignal.timeout(60_000) });
    if (!res.ok) throw new Error("The image could not be downloaded from the provider.");
    bytes = Buffer.from(await res.arrayBuffer());
  } else {
    throw new Error("The model did not return an image.");
  }

  const id = crypto.randomUUID();
  const path = `${userId}/${id}.png`;
  await storeFile(supabase, path, bytes, "image/png");
  const { data: item, error } = await supabase
    .from("media_items")
    .insert({
      id,
      kind: "image",
      prompt,
      model_label: resolved.label,
      model_ref: resolved.id,
      status: "ready",
      storage_path: path,
    })
    .select("*")
    .single();
  if (error) throw new Error(error.message);

  void recordUsage(supabase, { userId, feature: "image", model: resolved.model, inputChars: prompt.length, units: 1 });
  void audit(supabase, {
    actorId: userId,
    type: "image.generated",
    detail: { model: resolved.model, size, fromImage: Boolean(options.reference), prompt },
  });
  return withUrl(supabase, item as MediaItem);
}
