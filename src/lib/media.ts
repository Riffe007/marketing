import type { SupabaseClient } from "@supabase/supabase-js";

export const MEDIA_BUCKET = "media";

export type MediaItem = {
  id: string;
  user_id: string;
  kind: "image" | "video";
  prompt: string;
  model_label: string | null;
  model_ref: string | null;
  status: "processing" | "ready" | "failed";
  storage_path: string | null;
  job_id: string | null;
  error: string | null;
  created_at: string;
};

export type MediaView = MediaItem & { url: string | null };

export const IMAGE_SIZES = [
  { id: "1024x1024", label: "Square" },
  { id: "1536x1024", label: "Landscape" },
  { id: "1024x1536", label: "Portrait" },
] as const;

/**
 * Off while there is no video service to use: OpenAI closed its video API in September 2026
 * without a replacement. This hides the Video screen, its API and the create_video tool.
 * Videos already made are kept. Turn it on once src/lib/videos.ts has a new provider.
 */
export const VIDEO_ENABLED: boolean = false;

export const VIDEO_SIZES = [
  { id: "1280x720", label: "Landscape (16:9)" },
  { id: "720x1280", label: "Portrait (9:16)" },
] as const;

export const VIDEO_SECONDS = ["4", "8", "12"] as const;

/** Vercel rejects request bodies over 4.5 MB, so reference images are capped below that. */
export const MAX_REFERENCE_BYTES = 4 * 1024 * 1024;

/** A link to a stored file that works for an hour. */
export async function signedUrl(supabase: SupabaseClient, path: string | null) {
  if (!path) return null;
  const { data } = await supabase.storage.from(MEDIA_BUCKET).createSignedUrl(path, 3600);
  return data?.signedUrl ?? null;
}

export async function withUrl(supabase: SupabaseClient, item: MediaItem): Promise<MediaView> {
  return { ...item, url: item.status === "ready" ? await signedUrl(supabase, item.storage_path) : null };
}

/** The signed-in person's own images or videos, newest first. */
export async function listMedia(
  supabase: SupabaseClient,
  userId: string,
  kind: MediaItem["kind"],
): Promise<MediaView[]> {
  const { data } = await supabase
    .from("media_items")
    .select("*")
    .eq("user_id", userId)
    .eq("kind", kind)
    .order("created_at", { ascending: false })
    .limit(60);
  return Promise.all(((data ?? []) as MediaItem[]).map((item) => withUrl(supabase, item)));
}

export async function storeFile(
  supabase: SupabaseClient,
  path: string,
  bytes: ArrayBuffer | Buffer,
  contentType: string,
) {
  const { error } = await supabase.storage
    .from(MEDIA_BUCKET)
    .upload(path, bytes, { contentType, upsert: true });
  if (error) throw new Error(`Could not save the file: ${error.message}`);
}

/** Reads the optional reference image from a form, enforcing type and size. */
export function referenceImage(formData: FormData): File | null {
  const file = formData.get("image");
  if (!(file instanceof File) || file.size === 0) return null;
  if (!/^image\/(png|jpeg|webp)$/.test(file.type)) {
    throw new Error("The reference image must be a PNG, JPEG or WebP file.");
  }
  if (file.size > MAX_REFERENCE_BYTES) throw new Error("The reference image must be under 4 MB.");
  return file;
}
