import { NextResponse } from "next/server";
import { retrieveContext, type KbMatch } from "@/lib/kb";
import { resolveChat } from "@/lib/models";
import { audit, recordUsage, reviewOutgoingText } from "@/lib/policy";
import { SAVI_RULES } from "@/lib/prompt";
import { SITE_DESIGNER_PROMPT, siteRequest, type SiteAsset } from "@/lib/sites";
import { requireApiUser, userMessage } from "@/lib/api-auth";

export const maxDuration = 300;

/** Builds a page from its brief, or applies a requested change to the current page. Streams the HTML. */
export async function POST(request: Request, { params }: RouteContext<"/api/sites/[id]/generate">) {
  const { id } = await params;
  const auth = await requireApiUser("text");
  if (auth.error) return auth.error;
  const { supabase, user, profile } = auth;

  const { data: site } = await supabase.from("sites").select("id, name, brief, owner_id").eq("id", id).maybeSingle();
  if (!site) return NextResponse.json({ error: "Page not found" }, { status: 404 });

  const body = await request.json().catch(() => ({}));
  const instruction = typeof body.instruction === "string" ? body.instruction.trim().slice(0, 4000) : "";
  const current = typeof body.html === "string" ? body.html.slice(0, 200_000) : "";
  const assets: SiteAsset[] = (Array.isArray(body.assets) ? body.assets : [])
    .filter((a: SiteAsset) => typeof a?.url === "string" && /^https?:\/\//.test(a.url))
    .slice(0, 30);

  const review = reviewOutgoingText(`${site.brief ?? ""}\n${instruction}`, { id: user.id, role: profile.role });
  if (review.blocked) return NextResponse.json({ error: review.blocked }, { status: 422 });

  try {
    let context: KbMatch[] = [];
    try {
      context = await retrieveContext(supabase, `${site.name}\n${site.brief ?? ""}\n${instruction}`);
    } catch (error) {
      console.error("Knowledge base retrieval failed", error);
    }

    const { chat, model } = await resolveChat(supabase, typeof body.modelId === "string" ? body.modelId : null, user.id);
    const stream = chat.stream({
      model,
      messages: [
        { role: "system", content: `${SAVI_RULES}\n\n${SITE_DESIGNER_PROMPT}` },
        {
          role: "user",
          content: siteRequest({ name: site.name, brief: site.brief, assets, context, current, instruction }),
        },
      ],
    });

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
    const message = userMessage(error, "The page could not be built. Try again in a moment.");
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
