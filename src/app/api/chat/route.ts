import { NextResponse } from "next/server";
import type { Profile } from "@/lib/auth";
import { retrieveContext, type KbMatch } from "@/lib/kb";
import { resolveModel } from "@/lib/models";
import { audit, charsIn, recordUsage, reviewOutgoingText } from "@/lib/policy";
import { SAVI_RULES, advisorBlock } from "@/lib/prompt";
import { createClient } from "@/lib/supabase/server";

export const maxDuration = 120;

type Incoming = { role: "user" | "assistant"; content: string };

/** Open-ended chat with the SAVI assistant, grounded in the knowledge base. */
export async function POST(request: Request) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });

  const body = await request.json().catch(() => null);
  const messages: Incoming[] = (Array.isArray(body?.messages) ? body.messages : [])
    .filter(
      (m: Incoming) =>
        (m?.role === "user" || m?.role === "assistant") && typeof m.content === "string" && m.content,
    )
    .slice(-30)
    .map((m: Incoming) => ({ role: m.role, content: m.content.slice(0, 20000) }));
  const last = messages[messages.length - 1];
  if (!last || last.role !== "user") {
    return NextResponse.json({ error: "Type a message first." }, { status: 400 });
  }

  const { data: profileRow } = await supabase.from("profiles").select("*").eq("id", user.id).maybeSingle();
  const profile = (profileRow ?? { id: user.id, email: user.email ?? "", role: "advisor" }) as Profile;

  const review = reviewOutgoingText(last.content, { id: user.id, role: profile.role });
  if (review.blocked) return NextResponse.json({ error: review.blocked }, { status: 422 });

  try {
    const { client, model } = await resolveModel(supabase, typeof body.modelId === "string" ? body.modelId : null);

    // Retrieval is best-effort: an answer without references is better than none.
    let context: KbMatch[] = [];
    try {
      context = await retrieveContext(supabase, last.content);
    } catch (error) {
      console.error("Knowledge base retrieval failed", error);
    }

    const system = [
      SAVI_RULES,
      "You are the SAVI assistant inside the Marketing Hub. Help the advisor think through, plan, write and improve outreach and marketing, and answer questions about SAVI using the reference material. If you are asked something outside that, help briefly and say when you are unsure.",
      advisorBlock(profile),
      context.length
        ? `Reference material from SAVI's knowledge base (use what is relevant):\n\n${context
            .map((c, i) => `[${i + 1}] From "${c.title}":\n${c.content}`)
            .join("\n\n")}`
        : "No reference material matched this message. Do not state specific facts about SAVI or about benefits.",
      "Reply in plain text without markdown formatting.",
    ].join("\n\n");

    const stream = await client.chat.completions.create({
      model,
      messages: [{ role: "system", content: system }, ...messages],
      stream: true,
    });

    let outputChars = 0;
    const encoder = new TextEncoder();
    const readable = new ReadableStream<Uint8Array>({
      async start(controller) {
        try {
          for await (const chunk of stream) {
            const text = chunk.choices[0]?.delta?.content;
            if (text) {
              outputChars += text.length;
              controller.enqueue(encoder.encode(text));
            }
          }
        } catch (error) {
          console.error("Chat stream failed", error);
          controller.enqueue(encoder.encode("\n\n[The reply was interrupted. Please try again.]"));
        } finally {
          void recordUsage(supabase, { userId: user.id, feature: "chat", model, inputChars: system.length + charsIn(messages), outputChars });
          controller.close();
        }
      },
    });

    void audit(supabase, { actorId: user.id, type: "chat.message", detail: { model } });
    return new Response(readable, {
      headers: {
        "Content-Type": "text/plain; charset=utf-8",
        "Cache-Control": "no-store",
        "x-kb-sources": encodeURIComponent(JSON.stringify([...new Set(context.map((c) => c.title))])),
      },
    });
  } catch (error) {
    console.error("Chat failed", error);
    const message = error instanceof Error ? error.message : "The chat failed.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
