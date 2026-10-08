import { CHANNEL_IDS } from "@/lib/channels";
import { retrieveContext } from "@/lib/kb";
import type { ToolDef } from "./types";

export const BUILTIN_TOOLS: ToolDef[] = [
  {
    name: "search_knowledge_base",
    label: "Search knowledge base",
    description:
      "Search SAVI's knowledge base for facts about SAVI's programs, events, brand voice and approved wording about benefits. Use this before stating anything specific about SAVI.",
    parameters: {
      type: "object",
      properties: { query: { type: "string", description: "What to look for" } },
      required: ["query"],
    },
    async execute(args, ctx) {
      const matches = await retrieveContext(ctx.supabase, String(args.query ?? ""));
      if (!matches.length) return "No matching material in the knowledge base.";
      return matches.map((m) => ({ source: m.title, text: m.content }));
    },
  },
  {
    name: "save_draft",
    label: "Save draft to library",
    description:
      "Save a finished piece of content to the advisor's library as a draft so they can review, schedule and post it.",
    parameters: {
      type: "object",
      properties: {
        channel: { type: "string", enum: [...CHANNEL_IDS] },
        title: { type: "string", description: "Short title, or the subject line for an email" },
        body: { type: "string", description: "The full content" },
      },
      required: ["channel", "title", "body"],
    },
    async execute(args, ctx) {
      const channel = String(args.channel ?? "");
      if (!CHANNEL_IDS.includes(channel)) throw new Error(`Unknown channel "${channel}".`);
      const { data, error } = await ctx.supabase
        .from("content_items")
        .insert({
          channel,
          title: String(args.title ?? "Untitled").slice(0, 200),
          body: String(args.body ?? ""),
        })
        .select("id")
        .single();
      if (error) throw new Error(error.message);
      return { saved: true, id: data.id, link: `/library/${data.id}` };
    },
  },
  {
    name: "list_library",
    label: "Read my library",
    description:
      "List the advisor's most recent saved content (title, channel, status, scheduled time), optionally filtered by status.",
    parameters: {
      type: "object",
      properties: {
        status: { type: "string", enum: ["draft", "in_review", "approved", "posted"] },
      },
    },
    async execute(args, ctx) {
      let query = ctx.supabase
        .from("content_items")
        .select("id, channel, title, status, scheduled_for, created_at")
        .eq("user_id", ctx.userId)
        .order("created_at", { ascending: false })
        .limit(25);
      if (typeof args.status === "string") query = query.eq("status", args.status);
      const { data, error } = await query;
      if (error) throw new Error(error.message);
      return data;
    },
  },
];
