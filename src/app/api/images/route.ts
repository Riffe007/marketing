import { NextResponse } from "next/server";
import { generateImage } from "@/lib/images";
import { IMAGE_SIZES, referenceImage } from "@/lib/media";
import { reviewOutgoingText } from "@/lib/policy";
import { requireApiUser, userMessage } from "@/lib/api-auth";

export const maxDuration = 300;

type Size = (typeof IMAGE_SIZES)[number]["id"];

/** Creates an image from a description, optionally starting from a reference image. */
export async function POST(request: Request) {
  const auth = await requireApiUser("media");
  if (auth.error) return auth.error;
  const { supabase, user, profile } = auth;

  try {
    const form = await request.formData();
    const prompt = String(form.get("prompt") ?? "").trim().slice(0, 4000);
    if (!prompt) return NextResponse.json({ error: "Describe the image you want." }, { status: 400 });
    const size = (IMAGE_SIZES.find((s) => s.id === form.get("size"))?.id ?? "1024x1024") as Size;
    const reference = referenceImage(form);

    const review = reviewOutgoingText(prompt, { id: user.id, role: profile.role });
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
    const message = userMessage(error, "The image could not be made. Try again, or change the description.");
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
