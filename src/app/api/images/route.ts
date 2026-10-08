import { NextResponse } from "next/server";
import type { Profile } from "@/lib/auth";
import { IMAGE_SIZES, referenceImage, storeFile, withUrl, type MediaItem } from "@/lib/media";
import { resolveModel } from "@/lib/models";
import { audit, recordUsage, reviewOutgoingText } from "@/lib/policy";
import { createClient } from "@/lib/supabase/server";

export const maxDuration = 300;

type Size = (typeof IMAGE_SIZES)[number]["id"];

/** Creates an image from a description, optionally starting from a reference image. */
export async function POST(request: Request) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });

  try {
    const form = await request.formData();
    const prompt = String(form.get("prompt") ?? "").trim().slice(0, 4000);
    if (!prompt) return NextResponse.json({ error: "Describe the image you want." }, { status: 400 });
    const size = (IMAGE_SIZES.find((s) => s.id === form.get("size"))?.id ?? "1024x1024") as Size;
    const reference = referenceImage(form);

    const { data: profile } = await supabase.from("profiles").select("role").eq("id", user.id).maybeSingle();
    const review = reviewOutgoingText(prompt, { id: user.id, role: (profile as Profile | null)?.role ?? "advisor" });
    if (review.blocked) return NextResponse.json({ error: review.blocked }, { status: 422 });

    const resolved = await resolveModel(supabase, String(form.get("modelId") ?? "") || null, "image");
    const result = reference
      ? await resolved.client.images.edit({ model: resolved.model, prompt, image: reference, size })
      : await resolved.client.images.generate({ model: resolved.model, prompt, size });

    const output = result.data?.[0];
    let bytes: Buffer;
    if (output?.b64_json) {
      bytes = Buffer.from(output.b64_json, "base64");
    } else if (output?.url) {
      bytes = Buffer.from(await (await fetch(output.url)).arrayBuffer());
    } else {
      throw new Error("The model did not return an image.");
    }

    const id = crypto.randomUUID();
    const path = `${user.id}/${id}.png`;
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

    void recordUsage(supabase, { userId: user.id, feature: "image", model: resolved.model, inputChars: prompt.length, units: 1 });
    void audit(supabase, {
      actorId: user.id,
      type: "image.generated",
      detail: { model: resolved.model, size, fromImage: Boolean(reference), prompt },
    });
    return NextResponse.json({ item: await withUrl(supabase, item as MediaItem) });
  } catch (error) {
    console.error("Image generation failed", error);
    const message = error instanceof Error ? error.message : "Image generation failed.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
