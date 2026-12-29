import { NextResponse } from "next/server";
import { requireApiUser, userMessage } from "@/lib/api-auth";
import { resolveChat } from "@/lib/models";
import { recordUsage, reviewOutgoingText } from "@/lib/policy";
import { SAVI_RULES } from "@/lib/prompt";

export const maxDuration = 120;

const INSTRUCTIONS = `You direct short videos for SAVI. Turn the idea into one description a video model can film: a single continuous scene with the setting, who is in it, what happens, camera movement, light, mood and sound. Fit the action to the length given. No on-screen text, logos, real people or official military insignia. Reply with the description only, in one paragraph of at most 120 words.

${SAVI_RULES}`;

/** The hub's writing model (Claude, if that is the default) turns a rough idea into a filmable scene. */
export async function POST(request: Request) {
  const auth = await requireApiUser("text");
  if (auth.error) return auth.error;
  const { supabase, user, profile } = auth;
  try {
    const body = (await request.json().catch(() => null)) as { idea?: unknown; seconds?: unknown } | null;
    const idea = String(body?.idea ?? "").trim().slice(0, 2000);
    if (!idea) return NextResponse.json({ error: "Describe your idea in a few words first." }, { status: 400 });
    const review = reviewOutgoingText(idea, { id: user.id, role: profile.role });
    if (review.blocked) return NextResponse.json({ error: review.blocked }, { status: 422 });

    const { chat, model, label } = await resolveChat(supabase);
    const result = await chat.complete({
      model,
      messages: [
        { role: "system", content: INSTRUCTIONS },
        { role: "user", content: `Length: ${Number(body?.seconds) || 8} seconds.\nIdea: ${idea}` },
      ],
      timeoutMs: 90_000,
    });
    void recordUsage(supabase, { userId: user.id, feature: "video", model, inputChars: idea.length, outputChars: result.text.length, ...result.usage });
    if (result.stopReason === "refusal" || !result.text.trim()) return NextResponse.json({ error: "Describe the idea another way and try again." }, { status: 422 });
    return NextResponse.json({ text: result.text.trim(), label });
  } catch (error) {
    console.error("Video description failed", error);
    return NextResponse.json({ error: userMessage(error, "The scene could not be written. Try again.") }, { status: 500 });
  }
}
