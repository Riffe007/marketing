import { CHANNEL_IDS } from "@/lib/channels";
import { generateImage } from "@/lib/images";
import { retrieveContext } from "@/lib/kb";
import { IMAGE_SIZES } from "@/lib/media";
import { audit } from "@/lib/policy";
import { HUB_TOOLS } from "./hub";
import type { ToolDef } from "./types";

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const optional = (value: unknown, max: number) => (typeof value === "string" && value.trim() ? value.trim().slice(0, max) : null);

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
      "Save a finished piece of content to the advisor's library as a draft so they can review, schedule and post it. Attach an image made with generate_image by passing its image_id, and link it to a campaign with campaign_id.",
    parameters: {
      type: "object",
      properties: {
        channel: { type: "string", enum: [...CHANNEL_IDS] },
        title: { type: "string", description: "Short title, or the subject line for an email" },
        body: { type: "string", description: "The full content" },
        image_id: { type: "string", description: "Optional: the image_id returned by generate_image" },
        campaign_id: { type: "string", description: "Optional: the campaign_id returned by create_campaign" },
      },
      required: ["channel", "title", "body"],
    },
    async execute(args, ctx) {
      const channel = String(args.channel ?? "");
      if (!CHANNEL_IDS.includes(channel)) throw new Error(`Unknown channel "${channel}".`);
      // Only the advisor's own images: attaching an image lets reviewers of the draft see it.
      const imageId = optional(args.image_id, 36);
      if (imageId) {
        const { data: image } = await ctx.supabase
          .from("media_items")
          .select("id")
          .eq("id", imageId)
          .eq("user_id", ctx.userId)
          .eq("kind", "image")
          .maybeSingle();
        if (!image) throw new Error("That image_id is not one of your images. Use the id generate_image returned.");
      }
      const { data, error } = await ctx.supabase
        .from("content_items")
        .insert({
          channel,
          title: String(args.title ?? "Untitled").slice(0, 200),
          body: String(args.body ?? ""),
          media_id: imageId,
          campaign_id: optional(args.campaign_id, 36),
        })
        .select("id")
        .single();
      if (error) throw new Error(error.message);
      return { saved: true, id: data.id, link: `/library/${data.id}` };
    },
  },
  {
    name: "generate_image",
    label: "Create an image",
    description:
      "Create an image for an ad, post or campaign with the hub's image model and save it to the advisor's images. Describe the scene, style, colours and any text to show in detail. Do not show real people's faces or official military insignia. Returns an image_id to attach to a draft.",
    parameters: {
      type: "object",
      properties: {
        prompt: { type: "string", description: "A detailed description of the image" },
        size: { type: "string", enum: IMAGE_SIZES.map((s) => s.id), description: "Square suits most posts" },
      },
      required: ["prompt"],
    },
    async execute(args, ctx) {
      const size = IMAGE_SIZES.find((s) => s.id === args.size)?.id;
      const item = await generateImage(ctx.supabase, ctx.userId, { prompt: String(args.prompt ?? ""), size });
      return { image_id: item.id, image_url: item.url, link: "/images" };
    },
  },
  {
    name: "create_campaign",
    label: "Create a campaign",
    description:
      "Create a campaign in the hub to group related content. It starts in planning and publishes nothing. Returns a campaign_id to link drafts to it.",
    parameters: {
      type: "object",
      properties: {
        name: { type: "string" },
        goal: { type: "string", description: "What the campaign should achieve" },
        audience: { type: "string", description: "Who it is for" },
        key_message: { type: "string", description: "The main message" },
        channels: { type: "array", items: { type: "string", enum: [...CHANNEL_IDS] } },
        start_date: { type: "string", description: "YYYY-MM-DD" },
        end_date: { type: "string", description: "YYYY-MM-DD" },
      },
      required: ["name"],
    },
    async execute(args, ctx) {
      const name = optional(args.name, 120);
      if (!name) throw new Error("The campaign needs a name.");
      const start = typeof args.start_date === "string" && DATE.test(args.start_date) ? args.start_date : null;
      const end = typeof args.end_date === "string" && DATE.test(args.end_date) ? args.end_date : null;
      if (start && end && end < start) throw new Error("The end date is before the start date.");
      const { data, error } = await ctx.supabase
        .from("campaigns")
        .insert({
          name,
          goal: optional(args.goal, 1000),
          audience: optional(args.audience, 300),
          key_message: optional(args.key_message, 1000),
          channels: (Array.isArray(args.channels) ? args.channels : []).map(String).filter((c) => CHANNEL_IDS.includes(c)),
          start_date: start,
          end_date: end,
        })
        .select("id")
        .single();
      if (error) throw new Error(error.message);
      void audit(ctx.supabase, { actorId: ctx.userId, type: "campaign.created", detail: { name, by: "assistant" } });
      return { campaign_id: data.id, link: `/campaigns/${data.id}` };
    },
  },
  {
    name: "list_campaigns",
    label: "Read campaigns",
    description: "List the most recent campaigns the advisor can see (name, status, dates), to add content to an existing one.",
    parameters: { type: "object", properties: {} },
    async execute(_args, ctx) {
      const { data, error } = await ctx.supabase
        .from("campaigns")
        .select("id, name, status, start_date, end_date, goal")
        .order("created_at", { ascending: false })
        .limit(25);
      if (error) throw new Error(error.message);
      return data;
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
  ...HUB_TOOLS,
];
