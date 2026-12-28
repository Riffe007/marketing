import { NextResponse } from "next/server";
import { aiProblem } from "@/lib/ai/errors";
import { resolveChat } from "@/lib/models";
import { audit, recordUsage } from "@/lib/policy";
import { loadBenchmarks, loadPieces, readFilter, scopeFilter } from "@/lib/report-data";
import { digest } from "@/lib/reports";
import { loadSalesforce, salesforceDigest } from "@/lib/salesforce";
import { requireApiUser, userMessage } from "@/lib/api-auth";
import { dateOnly, periodLabel, scopeTitle } from "@/app/(app)/insights/scope";

export const maxDuration = 120;

/** Asks the AI what the results in the current report say, and what to do next. */
export async function POST(request: Request) {
  const auth = await requireApiUser("text");
  if (auth.error) return auth.error;
  const { supabase, user, profile } = auth;

  const body = await request.json().catch(() => ({}));
  // An advisor may only narrow the analysis to their own pieces, never to a colleague's.
  const filter = scopeFilter(readFilter(body && typeof body === "object" ? body : {}), profile);
  const [pieces, benchmarks, campaign, crm] = await Promise.all([
    loadPieces(supabase, filter),
    loadBenchmarks(supabase),
    filter.campaign
      ? supabase.from("campaigns").select("name").eq("id", filter.campaign).maybeSingle().then(({ data }) => data?.name ?? null)
      : Promise.resolve(null),
    // The database gives these totals to leaders only. They are not about one person's pieces.
    filter.userId ? Promise.resolve([]) : loadSalesforce(supabase, filter.campaign),
  ]);
  if (!pieces.some((p) => p.metrics)) {
    return NextResponse.json({ error: "There are no recorded results in this report to analyse yet." }, { status: 400 });
  }

  // What is being analysed, named in the prompt and on the saved copy.
  const today = dateOnly(Date.now());
  const scope = { from: filter.from, to: filter.to, campaign: filter.campaign, campaign_name: campaign, person: filter.userId };
  const period = periodLabel(filter.from, filter.to, today);
  const scopeWords = `Period: ${period}${filter.from || filter.to ? ` (${filter.from ?? "start"} to ${filter.to ?? today})` : ""}. Campaign: ${
    filter.campaign ? (campaign ?? "one campaign") : "all campaigns"
  }.${filter.userId ? " Only one team member's pieces." : ""}`;

  try {
    const summary = digest(pieces, benchmarks) + salesforceDigest(crm);
    const { chat, model } = await resolveChat(supabase);
    const stream = chat.stream({
      model,
      messages: [
        {
          role: "system",
          content:
            "You are a marketing analyst for SAVI, a nonprofit serving military members, veterans and their families. You are given the results of SAVI's posted marketing pieces. Write a short, plain-language analysis for the team:\n1. What worked, citing the specific pieces and numbers.\n2. What underperformed, and the most likely reason.\n3. How SAVI compares with the benchmarks, where given.\n4. Three concrete things to do differently in the next campaign.\nOnly use the numbers provided. If the data is too thin to support a conclusion (few pieces, small reach, missing results), say so plainly instead of guessing. Do not invent benchmarks. Plain text, no markdown.\n" +
            `Say at the start what you are looking at. ${scopeWords}`,
        },
        { role: "user", content: summary },
      ],
    });

    let outputChars = 0;
    let full = "";
    const encoder = new TextEncoder();
    const readable = new ReadableStream<Uint8Array>({
      async start(controller) {
        try {
          for await (const text of stream) {
            outputChars += text.length;
            full += text;
            controller.enqueue(encoder.encode(text));
          }
          // Keep a copy for the team. Saved before the stream closes so the page, refreshed when
          // the text ends, already lists it. A failed save is logged, never shown as a failed analysis.
          if (full.trim()) {
            try {
              const { error } = await supabase.from("insight_reports").insert({
                created_by: user.id,
                title: scopeTitle(scope, today),
                scope,
                body: full.trim().slice(0, 20000),
                model,
                pieces: pieces.length,
              });
              if (error) console.error("Could not save the analysis", error.message);
            } catch (error) {
              console.error("Could not save the analysis", error);
            }
          }
        } catch (error) {
          console.error("Insights stream failed", error);
          controller.enqueue(encoder.encode(`\n\n[${aiProblem(error, profile.role === "admin") ?? "The analysis was interrupted. Please try again."}]`));
        } finally {
          void recordUsage(supabase, { userId: user.id, feature: "insights", model, inputChars: summary.length, outputChars });
          controller.close();
        }
      },
    });
    void audit(supabase, { actorId: user.id, type: "report.insights", detail: { model, pieces: pieces.length, scope } });
    return new Response(readable, { headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("Insights failed", error);
    const message = userMessage(error, "The analysis failed. Try again in a moment.");
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
