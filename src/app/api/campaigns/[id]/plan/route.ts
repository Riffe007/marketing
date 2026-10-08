import { NextResponse } from "next/server";
import type { Profile } from "@/lib/auth";
import { CHANNELS, CHANNEL_IDS } from "@/lib/channels";
import { retrieveContext, type KbMatch } from "@/lib/kb";
import { resolveModel } from "@/lib/models";
import { loadPieces } from "@/lib/report-data";
import { reach, topPieces } from "@/lib/reports";
import { audit, recordUsage, reviewOutgoingText } from "@/lib/policy";
import { SAVI_RULES, advisorBlock } from "@/lib/prompt";
import { createClient } from "@/lib/supabase/server";

export const maxDuration = 300;

type Piece = { channel: string; title: string; body: string; day: number };

/** Plans a campaign: proposes a schedule of pieces across its channels and drafts each one. */
export async function POST(_request: Request, { params }: RouteContext<"/api/campaigns/[id]/plan">) {
  const { id } = await params;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });

  const { data: campaign } = await supabase.from("campaigns").select("*").eq("id", id).maybeSingle();
  if (!campaign) return NextResponse.json({ error: "Campaign not found" }, { status: 404 });

  const { data: profileRow } = await supabase.from("profiles").select("*").eq("id", user.id).maybeSingle();
  const profile = (profileRow ?? { id: user.id, email: user.email ?? "", role: "advisor" }) as Profile;

  const brief = [campaign.name, campaign.goal, campaign.audience, campaign.key_message].filter(Boolean).join("\n");
  const review = reviewOutgoingText(brief, { id: user.id, role: profile.role });
  if (review.blocked) return NextResponse.json({ error: review.blocked }, { status: 422 });

  const channels = (campaign.channels as string[]).filter((c) => CHANNEL_IDS.includes(c));
  const chosen = CHANNELS.filter((c) => (channels.length ? channels : ["linkedin", "facebook", "email"]).includes(c.id));
  const start = campaign.start_date ? new Date(`${campaign.start_date}T00:00:00Z`) : new Date();
  const end = campaign.end_date ? new Date(`${campaign.end_date}T00:00:00Z`) : new Date(start.getTime() + 13 * 86400000);
  const days = Math.max(1, Math.round((end.getTime() - start.getTime()) / 86400000) + 1);

  try {
    let context: KbMatch[] = [];
    try {
      context = await retrieveContext(supabase, brief);
    } catch (error) {
      console.error("Knowledge base retrieval failed", error);
    }

    // What has worked before, so new plans build on real results rather than starting cold.
    const past = topPieces(await loadPieces(supabase, {}), 5);
    const lessons = past.length
      ? `Past pieces that performed best for SAVI (learn from their angle and format, do not copy them):\n${past
          .map(({ piece }) => `- [${piece.channel}] "${piece.title}": ${piece.metrics!.conversions} sign-ups and ${piece.metrics!.clicks} clicks from ${reach(piece.metrics!)} people reached`)
          .join("\n")}`
      : "";

    const { client, model } = await resolveModel(supabase);
    const completion = await client.chat.completions.create({
      model,
      response_format: { type: "json_object" },
      messages: [
        {
          role: "system",
          content: `${SAVI_RULES}\n\nYou are planning a marketing campaign plan. Reply with JSON only, in the form {"pieces":[{"channel":"...","title":"...","body":"...","day":1}]}.`,
        },
        {
          role: "user",
          content: [
            `Campaign: ${campaign.name}`,
            campaign.goal && `Goal: ${campaign.goal}`,
            campaign.audience && `Audience: ${campaign.audience}`,
            campaign.key_message && `Key message: ${campaign.key_message}`,
            `Length: ${days} day(s). "day" is the day of the campaign each piece goes out, from 1 to ${days}.`,
            `Channels and formats:\n${chosen.map((c) => `- "${c.id}": ${c.guide}`).join("\n")}`,
            `Plan between ${Math.min(4, chosen.length + 1)} and ${Math.min(10, Math.max(4, chosen.length * 3))} pieces, spread across the campaign so they build on each other: announce, explain, remind, follow up. Write every piece in full, ready to review. "title" is a short label (the subject line for an email).`,
            advisorBlock(profile),
            lessons,
            context.length
              ? `Reference material from SAVI's knowledge base:\n\n${context.map((c, i) => `[${i + 1}] From "${c.title}":\n${c.content}`).join("\n\n")}`
              : "Reference material: none. Use [placeholders] for specific facts.",
          ]
            .filter(Boolean)
            .join("\n\n"),
        },
      ],
    });

    const raw = completion.choices[0]?.message?.content ?? "";
    void recordUsage(supabase, {
      userId: user.id,
      feature: "campaign-plan",
      model,
      inputChars: brief.length,
      outputChars: raw.length,
      inputTokens: completion.usage?.prompt_tokens,
      outputTokens: completion.usage?.completion_tokens,
    });
    let pieces: Piece[] = [];
    try {
      const parsed = JSON.parse(raw.slice(raw.indexOf("{"), raw.lastIndexOf("}") + 1));
      pieces = Array.isArray(parsed.pieces) ? parsed.pieces : [];
    } catch {
      throw new Error("The model's plan could not be read. Please try again.");
    }
    const rows = pieces
      .filter((p) => CHANNEL_IDS.includes(p?.channel) && typeof p.body === "string" && p.body.trim())
      .slice(0, 12)
      .map((p) => {
        const day = Math.min(days, Math.max(1, Math.round(Number(p.day) || 1)));
        // A suggested time of 9am US Eastern; the advisor can move it.
        const when = new Date(start.getTime() + (day - 1) * 86400000 + 14 * 3600000);
        return {
          campaign_id: id,
          channel: p.channel,
          title: String(p.title || campaign.name).slice(0, 200),
          body: p.body,
          topic: campaign.name,
          audience: campaign.audience,
          scheduled_for: when.toISOString(),
        };
      });
    if (!rows.length) throw new Error("The model did not return any usable pieces. Please try again.");

    const { error } = await supabase.from("content_items").insert(rows);
    if (error) throw new Error(error.message);

    void audit(supabase, { actorId: user.id, type: "campaign.planned", detail: { id, pieces: rows.length, model } });
    return NextResponse.json({ created: rows.length });
  } catch (error) {
    console.error("Campaign planning failed", error);
    const message = error instanceof Error ? error.message : "Planning failed.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
