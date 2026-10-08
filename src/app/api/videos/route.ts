import { NextResponse } from "next/server";
import type { Profile } from "@/lib/auth";
import { VIDEO_SECONDS, VIDEO_SIZES, referenceImage, type MediaItem } from "@/lib/media";
import { resolveModel } from "@/lib/models";
import { audit, recordUsage, reviewOutgoingText } from "@/lib/policy";
import { createClient } from "@/lib/supabase/server";

export const maxDuration = 120;

/**
 * Starts a video from a description, optionally using an image as the opening
 * frame. Videos take minutes, so this only starts the job; the page then asks
 * /api/videos/[id] until it is finished.
 */
export async function POST(request: Request) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });

  try {
    const form = await request.formData();
    const prompt = String(form.get("prompt") ?? "").trim().slice(0, 4000);
    if (!prompt) return NextResponse.json({ error: "Describe the video you want." }, { status: 400 });
    const size = VIDEO_SIZES.find((s) => s.id === form.get("size"))?.id ?? "1280x720";
    const seconds = VIDEO_SECONDS.find((s) => s === form.get("seconds")) ?? "4";
    const reference = referenceImage(form);

    const { data: profile } = await supabase.from("profiles").select("role").eq("id", user.id).maybeSingle();
    const review = reviewOutgoingText(prompt, { id: user.id, role: (profile as Profile | null)?.role ?? "advisor" });
    if (review.blocked) return NextResponse.json({ error: review.blocked }, { status: 422 });

    const resolved = await resolveModel(supabase, String(form.get("modelId") ?? "") || null, "video");
    const job = await resolved.client.videos.create({
      model: resolved.model,
      prompt,
      size,
      seconds,
      ...(reference ? { input_reference: reference } : {}),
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

    void recordUsage(supabase, { userId: user.id, feature: "video", model: resolved.model, inputChars: prompt.length, units: Number(seconds) });
    void audit(supabase, {
      actorId: user.id,
      type: "video.started",
      detail: { model: resolved.model, size, seconds, fromImage: Boolean(reference), prompt },
    });
    return NextResponse.json({ item: { ...(item as MediaItem), url: null } });
  } catch (error) {
    console.error("Video generation failed to start", error);
    const message = error instanceof Error ? error.message : "The video could not be started.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
