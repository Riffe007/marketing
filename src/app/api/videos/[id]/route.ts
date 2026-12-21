import { NextResponse } from "next/server";
import { requireApiUser } from "@/lib/api-auth";
import { withUrl, type MediaItem } from "@/lib/media";
import { checkVideo } from "@/lib/videos";

export const maxDuration = 300;

/** Checks on a video that is being made, and saves the file once it is finished. */
export async function GET(_request: Request, { params }: RouteContext<"/api/videos/[id]">) {
  const { id } = await params;
  const auth = await requireApiUser();
  if (auth.error) return auth.error;
  const { supabase, user } = auth;

  const { data } = await supabase
    .from("media_items")
    .select("*")
    .eq("id", id)
    .eq("user_id", user.id)
    .eq("kind", "video")
    .maybeSingle();
  const item = data as MediaItem | null;
  if (!item) return NextResponse.json({ error: "Video not found" }, { status: 404 });

  const result = await checkVideo(supabase, item);
  const url = result.item.status === "ready" ? (await withUrl(supabase, result.item)).url : null;
  return NextResponse.json({ item: { ...result.item, url }, progress: result.progress, warning: result.warning });
}
