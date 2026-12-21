import type { SupabaseClient } from "@supabase/supabase-js";
import type { Profile } from "@/lib/auth";
import { CHANNELS, CHANNEL_IDS } from "@/lib/channels";
import { retrieveContext, type KbMatch } from "@/lib/kb";
import { resolveChat } from "@/lib/models";
import { audit, recordUsage, reviewOutgoingText } from "@/lib/policy";
import { MARKETING_PLAYBOOK } from "@/lib/playbook";
import { SAVI_RULES, advisorBlock } from "@/lib/prompt";
import { loadPieces } from "@/lib/report-data";
import { reach, topPieces } from "@/lib/reports";

type Piece = { channel: string; title: string; body: string; day: number };

/** The plan's shape. Claude is held to it exactly; other providers are asked for JSON and checked below. */
const PLAN_SCHEMA = {
  type: "object",
  properties: {
    pieces: {
      type: "array",
      items: {
        type: "object",
        properties: {
          channel: { type: "string", enum: [...CHANNEL_IDS] },
          title: { type: "string" },
          body: { type: "string" },
          day: { type: "integer" },
        },
        required: ["channel", "title", "body", "day"],
        additionalProperties: false,
      },
    },
  },
  required: ["pieces"],
  additionalProperties: false,
};

export type PlannableCampaign = {
  id: string;
  name: string;
  goal: string | null;
  audience: string | null;
  key_message: string | null;
  channels: string[];
  start_date: string | null;
  end_date: string | null;
};

/**
 * Plans a campaign: proposes a schedule of pieces across its channels, writes
 * each one, and saves them as drafts belonging to `author`. Used when a person
 * presses "Plan with AI" (their own session) and by automations (the server's
 * client, acting for the automation's owner). Returns how many pieces were made.
 */
export async function planCampaign(
  db: SupabaseClient,
  campaign: PlannableCampaign,
  author: Profile,
  automated = false,
): Promise<number> {
  const brief = [campaign.name, campaign.goal, campaign.audience, campaign.key_message].filter(Boolean).join("\n");
  const review = reviewOutgoingText(brief, { id: author.id, role: author.role });
  if (review.blocked) throw new Error(review.blocked);

  const channels = (campaign.channels as string[]).filter((c) => CHANNEL_IDS.includes(c));
  const chosen = CHANNELS.filter((c) => (channels.length ? channels : ["linkedin", "facebook", "email"]).includes(c.id));
  const start = campaign.start_date ? new Date(`${campaign.start_date}T00:00:00Z`) : new Date();
  const end = campaign.end_date ? new Date(`${campaign.end_date}T00:00:00Z`) : new Date(start.getTime() + 13 * 86400000);
  const days = Math.max(1, Math.round((end.getTime() - start.getTime()) / 86400000) + 1);

  let context: KbMatch[] = [];
  try {
    context = await retrieveContext(db, brief);
  } catch (error) {
    console.error("Knowledge base retrieval failed", error);
  }

  // What has worked before, so new plans build on real results rather than starting cold.
  const past = topPieces(await loadPieces(db, {}), 5);
  const lessons = past.length
    ? `Past pieces that performed best for SAVI (learn from their angle and format, do not copy them):\n${past
        .map(({ piece }) => `- [${piece.channel}] "${piece.title}": ${piece.metrics!.conversions} sign-ups and ${piece.metrics!.clicks} clicks from ${reach(piece.metrics!)} people reached`)
        .join("\n")}`
    : "";

  const { chat, model } = await resolveChat(db, null, author.id);
  // A time limit, so a stalled request fails with a clear error well inside the server's own limit.
  const completion = await chat.complete({
    model,
    json: { schema: PLAN_SCHEMA },
    timeoutMs: 120_000,
    messages: [
      {
        role: "system",
        content: `${SAVI_RULES}\n\n${MARKETING_PLAYBOOK}\n\nYou are planning a marketing campaign plan. Reply with JSON only, in the form {"pieces":[{"channel":"...","title":"...","body":"...","day":1}]}.`,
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
          advisorBlock(author),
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

  const raw = completion.text;
  void recordUsage(db, {
    userId: author.id,
    feature: "campaign-plan",
    model,
    inputChars: brief.length,
    outputChars: raw.length,
    inputTokens: completion.usage.inputTokens,
    outputTokens: completion.usage.outputTokens,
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
        campaign_id: campaign.id,
        user_id: author.id,
        channel: p.channel,
        title: String(p.title || campaign.name).slice(0, 200),
        body: p.body,
        topic: campaign.name,
        audience: campaign.audience,
        scheduled_for: when.toISOString(),
      };
    });
  if (!rows.length) throw new Error("The model did not return any usable pieces. Please try again.");

  const { error } = await db.from("content_items").insert(rows);
  if (error) throw new Error(error.message);

  void audit(db, { actorId: author.id, type: "campaign.planned", detail: { id: campaign.id, pieces: rows.length, model, automated } });
  return rows.length;
}
