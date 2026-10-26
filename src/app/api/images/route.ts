import { NextResponse } from "next/server";
import type { Profile } from "@/lib/auth";
import { generateImage } from "@/lib/images";
import { IMAGE_SIZES, referenceImage } from "@/lib/media";
import { reviewOutgoingText } from "@/lib/policy";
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

    const item = await generateImage(supabase, user.id, {
      prompt,
      size,
      modelId: String(form.get("modelId") ?? "") || null,
      reference,
    });
    return NextResponse.json({ item });
  } catch (error) {
    console.error("Image generation failed", error);
    const message = error instanceof Error ? error.message : "Image generation failed.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
