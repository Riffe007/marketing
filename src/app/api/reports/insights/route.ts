import { NextResponse } from "next/server";
import { resolveModel } from "@/lib/models";
import { audit, recordUsage } from "@/lib/policy";
import { loadBenchmarks, loadPieces, readFilter } from "@/lib/report-data";
import { digest } from "@/lib/reports";
import { createClient } from "@/lib/supabase/server";

export const maxDuration = 120;

/** Asks the AI what the results in the current report say, and what to do next. */
export async function POST(request: Request) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });

  const body = await request.json().catch(() => ({}));
  const [pieces, benchmarks] = await Promise.all([loadPieces(supabase, readFilter(body ?? {})), loadBenchmarks(supabase)]);
  if (!pieces.some((p) => p.metrics)) {
    return NextResponse.json({ error: "There are no recorded results in this report to analyse yet." }, { status: 400 });
  }

  try {
    const summary = digest(pieces, benchmarks);
    const { client, model } = await resolveModel(supabase);
    const stream = await client.chat.completions.create({
      model,
      stream: true,
      messages: [
        {
          role: "system",
          content:
            "You are a marketing analyst for SAVI, a nonprofit serving military members, veterans and their families. You are given the results of SAVI's posted marketing pieces. Write a short, plain-language analysis for the team:\n1. What worked, citing the specific pieces and numbers.\n2. What underperformed, and the most likely reason.\n3. How SAVI compares with the benchmarks, where given.\n4. Three concrete things to do differently in the next campaign.\nOnly use the numbers provided. If the data is too thin to support a conclusion (few pieces, small reach, missing results), say so plainly instead of guessing. Do not invent benchmarks. Plain text, no markdown.",
        },
        { role: "user", content: summary },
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
          console.error("Insights stream failed", error);
          controller.enqueue(encoder.encode("\n\n[The analysis was interrupted. Please try again.]"));
        } finally {
          void recordUsage(supabase, { userId: user.id, feature: "insights", model, inputChars: summary.length, outputChars });
          controller.close();
        }
      },
    });
    void audit(supabase, { actorId: user.id, type: "report.insights", detail: { model, pieces: pieces.length } });
    return new Response(readable, { headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });
  } catch (error) {
    const message = error instanceof Error ? error.message : "The analysis failed.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
