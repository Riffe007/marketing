import { NextResponse } from "next/server";
import { aiProblem } from "@/lib/ai/errors";
import { CHANNEL_IDS } from "@/lib/channels";
import { retrieveContext, type KbMatch } from "@/lib/kb";
import { resolveChat } from "@/lib/models";
import { audit, recordUsage, reviewOutgoingText } from "@/lib/policy";
import { buildMessages, type GenerateInput } from "@/lib/prompt";
import { requireApiUser, userMessage } from "@/lib/api-auth";

export const maxDuration = 120;

const str = (value: unknown, max: number) =>
  typeof value === "string" ? value.trim().slice(0, max) : "";

export async function POST(request: Request) {
  const auth = await requireApiUser("text");
  if (auth.error) return auth.error;
  const { supabase, user, profile } = auth;

  const body = await request.json().catch(() => null);
  if (!body) return NextResponse.json({ error: "Invalid request" }, { status: 400 });

  const input: GenerateInput = {
    channel: str(body.channel, 40),
    topic: str(body.topic, 2000),
    tone: str(body.tone, 100),
    audience: str(body.audience, 200),
    cta: str(body.cta, 500),
    notes: str(body.notes, 6000),
    draft: str(body.draft, 20000),
    instruction: str(body.instruction, 1000),
  };

  if (!CHANNEL_IDS.includes(input.channel)) {
    return NextResponse.json({ error: "Unknown channel" }, { status: 400 });
  }
  const revising = Boolean(input.draft && input.instruction);
  if (!revising && !input.topic) {
    return NextResponse.json({ error: "A topic is required" }, { status: 400 });
  }

  const outgoing = [input.topic, input.notes, input.cta, input.draft, input.instruction].join("\n");
  const review = reviewOutgoingText(outgoing, { id: user.id, role: profile.role });
  if (review.blocked) return NextResponse.json({ error: review.blocked }, { status: 422 });

  try {
    // Retrieval is best-effort: a draft without references is better than no draft.
    let context: KbMatch[] = [];
    try {
      const query = revising
        ? `${input.instruction}\n${input.draft!.slice(0, 1500)}`
        : `${input.topic}\n${input.notes}`;
      context = await retrieveContext(supabase, query);
    } catch (error) {
      console.error("Knowledge base retrieval failed", error);
    }

    const { chat, model } = await resolveChat(supabase, str(body.modelId, 60) || null);
    const stream = chat.stream({ model, messages: buildMessages(input, profile, context) });

    let outputChars = 0;
    const encoder = new TextEncoder();
    const readable = new ReadableStream<Uint8Array>({
      async start(controller) {
        try {
          for await (const text of stream) {
            outputChars += text.length;
            controller.enqueue(encoder.encode(text));
          }
        } catch (error) {
          console.error("Generation stream failed", error);
          controller.enqueue(encoder.encode(`\n\n[${aiProblem(error, profile.role === "admin") ?? "Generation was interrupted. Please try again."}]`));
        } finally {
          void recordUsage(supabase, { userId: user.id, feature: "draft", model, inputChars: JSON.stringify(input).length + context.reduce((n, c) => n + c.content.length, 0), outputChars });
          controller.close();
        }
      },
    });

    const sources = [...new Set(context.map((c) => c.title))];
    void audit(supabase, {
      actorId: user.id,
      type: revising ? "draft.revised" : "draft.generated",
      detail: { channel: input.channel, model, sources },
    });
    return new Response(readable, {
      headers: {
        "Content-Type": "text/plain; charset=utf-8",
        "Cache-Control": "no-store",
        "x-kb-sources": encodeURIComponent(JSON.stringify(sources)),
      },
    });
  } catch (error) {
    console.error("Generation failed", error);
    const message = userMessage(error, "The draft could not be written. Try again in a moment.");
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
