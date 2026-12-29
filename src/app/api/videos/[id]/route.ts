import { NextResponse } from "next/server";
import { requireApiUser } from "@/lib/api-auth";
import { withUrl, type MediaItem } from "@/lib/media";

export const maxDuration = 30;

/** Whether a video that is being made is finished yet. */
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

  return NextResponse.json({ item: await withUrl(supabase, item) });
}
