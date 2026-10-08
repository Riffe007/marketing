import { NextResponse } from "next/server";
import { storeFile, withUrl, type MediaItem } from "@/lib/media";
import { resolveModel } from "@/lib/models";
import { createClient } from "@/lib/supabase/server";

export const maxDuration = 300;

/** Checks on a video that is being made, and saves the file once it is finished. */
export async function GET(_request: Request, { params }: RouteContext<"/api/videos/[id]">) {
  const { id } = await params;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });

  const { data } = await supabase
    .from("media_items")
    .select("*")
    .eq("id", id)
    .eq("user_id", user.id)
    .eq("kind", "video")
    .maybeSingle();
  const item = data as MediaItem | null;
  if (!item) return NextResponse.json({ error: "Video not found" }, { status: 404 });
  if (item.status !== "processing" || !item.job_id) {
    return NextResponse.json({ item: await withUrl(supabase, item), progress: 100 });
  }

  const finish = async (changes: Partial<MediaItem>) => {
    const { data: updated } = await supabase
      .from("media_items")
      .update(changes)
      .eq("id", id)
      .select("*")
      .single();
    return NextResponse.json({ item: await withUrl(supabase, (updated ?? item) as MediaItem), progress: 100 });
  };

  try {
    const { client } = await resolveModel(supabase, item.model_ref, "video");
    const job = await client.videos.retrieve(item.job_id);

    if (job.status === "failed") {
      return finish({ status: "failed", error: job.error?.message ?? "The model could not make this video." });
    }
    if (job.status !== "completed") {
      return NextResponse.json({ item: { ...item, url: null }, progress: job.progress ?? 0 });
    }

    const file = await client.videos.downloadContent(item.job_id);
    const path = `${user.id}/${id}.mp4`;
    await storeFile(supabase, path, await file.arrayBuffer(), "video/mp4");
    return finish({ status: "ready", storage_path: path });
  } catch (error) {
    console.error("Video status check failed", error);
    // Leave it as processing: a failed check is not a failed video, and the page will ask again.
    const message = error instanceof Error ? error.message : "Could not check on the video.";
    return NextResponse.json({ item: { ...item, url: null }, progress: 0, warning: message });
  }
}
