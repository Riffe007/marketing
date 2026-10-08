import { NextResponse } from "next/server";
import type { Profile } from "@/lib/auth";
import { retrieveContext, type KbMatch } from "@/lib/kb";
import { resolveModel } from "@/lib/models";
import { audit, recordUsage, reviewOutgoingText } from "@/lib/policy";
import { SAVI_RULES } from "@/lib/prompt";
import { SITE_DESIGNER_PROMPT, type SiteAsset } from "@/lib/sites";
import { createClient } from "@/lib/supabase/server";

export const maxDuration = 300;

/** Builds a page from its brief, or applies a requested change to the current page. Streams the HTML. */
export async function POST(request: Request, { params }: RouteContext<"/api/sites/[id]/generate">) {
  const { id } = await params;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });

  const { data: site } = await supabase.from("sites").select("id, name, brief, owner_id").eq("id", id).maybeSingle();
  if (!site) return NextResponse.json({ error: "Page not found" }, { status: 404 });

  const body = await request.json().catch(() => ({}));
  const instruction = typeof body.instruction === "string" ? body.instruction.trim().slice(0, 4000) : "";
  const current = typeof body.html === "string" ? body.html.slice(0, 200_000) : "";
  const assets: SiteAsset[] = (Array.isArray(body.assets) ? body.assets : [])
    .filter((a: SiteAsset) => typeof a?.url === "string" && /^https?:\/\//.test(a.url))
    .slice(0, 30);

  const { data: profile } = await supabase.from("profiles").select("role").eq("id", user.id).maybeSingle();
  const review = reviewOutgoingText(`${site.brief ?? ""}\n${instruction}`, {
    id: user.id,
    role: (profile as Profile | null)?.role ?? "advisor",
  });
  if (review.blocked) return NextResponse.json({ error: review.blocked }, { status: 422 });

  try {
    let context: KbMatch[] = [];
    try {
      context = await retrieveContext(supabase, `${site.name}\n${site.brief ?? ""}\n${instruction}`);
    } catch (error) {
      console.error("Knowledge base retrieval failed", error);
    }

    const { client, model } = await resolveModel(supabase, typeof body.modelId === "string" ? body.modelId : null);
    const stream = await client.chat.completions.create({
      model,
      stream: true,
      messages: [
        { role: "system", content: `${SAVI_RULES}\n\n${SITE_DESIGNER_PROMPT}` },
        {
          role: "user",
          content: [
            `Page name: ${site.name}`,
            `Brief: ${site.brief ?? "(none)"}`,
            assets.length
              ? `Media you may use:\n${assets.map((a) => `- ${a.kind}: ${a.url} (file name: ${a.name})`).join("\n")}`
              : "Media you may use: none.",
            context.length
              ? `Reference material from SAVI's knowledge base:\n\n${context.map((c, i) => `[${i + 1}] From "${c.title}":\n${c.content}`).join("\n\n")}`
              : "Reference material: none. Use [placeholders] for specific facts about SAVI.",
            current
              ? `This is the current page:\n\n${current}\n\nMake this change and return the complete updated document, keeping everything else as it is: ${instruction || "Improve the design and wording."}`
              : `Build the page.${instruction ? ` Also: ${instruction}` : ""}`,
          ].join("\n\n"),
        },
      ],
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
          console.error("Site generation stream failed", error);
        } finally {
          void recordUsage(supabase, { userId: user.id, feature: "website", model, inputChars: current.length + (site.brief?.length ?? 0) + instruction.length + context.reduce((n, c) => n + c.content.length, 0), outputChars });
          controller.close();
        }
      },
    });

    void audit(supabase, {
      actorId: user.id,
      type: current ? "site.revised" : "site.generated",
      detail: { id, model, instruction },
    });
    return new Response(readable, {
      headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
    });
  } catch (error) {
    console.error("Site generation failed", error);
    const message = error instanceof Error ? error.message : "The page could not be built.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
