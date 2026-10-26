import { channelLabel } from "@/lib/channels";
import { retrieveContext, type KbMatch } from "@/lib/kb";
import { MEDIA_BUCKET, VIDEO_SECONDS, VIDEO_SIZES } from "@/lib/media";
import { resolveModel } from "@/lib/models";
import { audit, recordUsage } from "@/lib/policy";
import { SAVI_RULES } from "@/lib/prompt";
import { loadPieces } from "@/lib/report-data";
import { SITE_BUCKET, SITE_DESIGNER_PROMPT, siteRequest, slugify, type SiteAsset } from "@/lib/sites";
import { startVideo } from "@/lib/videos";
import type { ToolDef } from "./types";

const ids = (value: unknown) =>
  (Array.isArray(value) ? value : []).map(String).filter((id) => /^[0-9a-f-]{36}$/.test(id)).slice(0, 50);

/**
 * The hub's own features, for the chat and agents. None of these publish or
 * send anything: pages, posts and videos still go through review and approval.
 */
export const HUB_TOOLS: ToolDef[] = [
  {
    name: "create_landing_page",
    label: "Build a web page",
    description:
      "Build a landing page for an event, program or campaign with the hub's website builder, and save it as a working copy (it is not public until an approver publishes it). Pass image_ids from generate_image to use them on the page. Returns a link to open and edit it in the builder.",
    parameters: {
      type: "object",
      properties: {
        name: { type: "string", description: "The page's name, e.g. the event or program" },
        brief: {
          type: "string",
          description: "What the page is for, who it is for, the key facts, and the call to action with its link",
        },
        campaign_id: { type: "string", description: "Optional: link the page to a campaign" },
        image_ids: { type: "array", items: { type: "string" }, description: "Optional: images to use on the page" },
      },
      required: ["name", "brief"],
    },
    async execute(args, ctx) {
      const name = String(args.name ?? "").trim().slice(0, 100);
      const brief = String(args.brief ?? "").trim().slice(0, 4000);
      if (!name || brief.length < 10) throw new Error("The page needs a name and a brief of at least a sentence.");

      // The slug becomes the public address, so make it unique with a short suffix if taken.
      let slug = slugify(name) || "page";
      if (slug.length < 2) slug = `page-${slug}`;
      const { data: clash } = await ctx.supabase.from("sites").select("id").eq("slug", slug).maybeSingle();
      if (clash) slug = `${slug}-${Math.random().toString(36).slice(2, 6)}`;
      const campaignId = ids([args.campaign_id])[0] ?? null;
      const { data: site, error } = await ctx.supabase
        .from("sites")
        .insert({ name, slug, brief, campaign_id: campaignId })
        .select("id")
        .single();
      if (error || !site) throw new Error(error?.message ?? "Could not create the page.");

      // Published pages are public, so the images are copied to the page's public folder;
      // the originals stay private in the advisor's media.
      const assets: SiteAsset[] = [];
      for (const imageId of ids(args.image_ids).slice(0, 8)) {
        const { data: item } = await ctx.supabase
          .from("media_items")
          .select("storage_path")
          .eq("id", imageId)
          .eq("user_id", ctx.userId)
          .eq("kind", "image")
          .maybeSingle();
        if (!item?.storage_path) continue;
        const { data: file } = await ctx.supabase.storage.from(MEDIA_BUCKET).download(item.storage_path);
        if (!file) continue;
        const path = `${ctx.userId}/${site.id}/${Date.now()}-image-${assets.length + 1}.png`;
        const { error: uploadError } = await ctx.supabase.storage
          .from(SITE_BUCKET)
          .upload(path, file, { contentType: "image/png" });
        if (uploadError) continue;
        assets.push({
          name: `image-${assets.length + 1}.png`,
          url: ctx.supabase.storage.from(SITE_BUCKET).getPublicUrl(path).data.publicUrl,
          kind: "image",
        });
      }

      let context: KbMatch[] = [];
      try {
        context = await retrieveContext(ctx.supabase, `${name}\n${brief}`);
      } catch (error) {
        console.error("Knowledge base retrieval failed", error);
      }
      const { client, model } = await resolveModel(ctx.supabase);
      const request = siteRequest({ name, brief, assets, context });
      const completion = await client.chat.completions.create({
        model,
        messages: [
          { role: "system", content: `${SAVI_RULES}\n\n${SITE_DESIGNER_PROMPT}` },
          { role: "user", content: request },
        ],
      });
      const html = (completion.choices[0]?.message?.content ?? "")
        .replace(/^```(?:html)?\s*/i, "")
        .replace(/```\s*$/, "")
        .trim();
      if (!html.toLowerCase().startsWith("<!doctype html")) throw new Error("The page could not be built. Try again.");
      await ctx.supabase.from("sites").update({ html, updated_at: new Date().toISOString() }).eq("id", site.id);

      void recordUsage(ctx.supabase, {
        userId: ctx.userId,
        feature: "website",
        model,
        inputChars: request.length,
        outputChars: html.length,
      });
      void audit(ctx.supabase, { actorId: ctx.userId, type: "site.generated", detail: { id: site.id, name, by: "assistant" } });
      return {
        page_id: site.id,
        link: `/sites/${site.id}`,
        images_used: assets.length,
        note: "Saved as a working copy. Open it in the builder to edit, then submit it for approval to publish.",
      };
    },
  },
  {
    name: "create_video",
    label: "Start a video",
    description:
      "Start a short video with the hub's video model. Videos take a few minutes: it appears on the Video screen when ready. Describe the scene, motion and style in detail. Do not show real people's faces or official military insignia.",
    parameters: {
      type: "object",
      properties: {
        prompt: { type: "string" },
        seconds: { type: "string", enum: [...VIDEO_SECONDS] },
        size: { type: "string", enum: VIDEO_SIZES.map((s) => s.id) },
      },
      required: ["prompt"],
    },
    async execute(args, ctx) {
      const item = await startVideo(ctx.supabase, ctx.userId, {
        prompt: String(args.prompt ?? ""),
        seconds: typeof args.seconds === "string" ? args.seconds : undefined,
        size: typeof args.size === "string" ? args.size : undefined,
      });
      return { video_id: item.id, status: "processing", link: "/video" };
    },
  },
  {
    name: "schedule_draft",
    label: "Schedule a piece",
    description:
      "Set when one of the advisor's own pieces should go out. It only publishes at that time if it has been approved by then.",
    parameters: {
      type: "object",
      properties: {
        content_id: { type: "string" },
        when: { type: "string", description: "Date and time in ISO 8601 with a time zone, e.g. 2026-11-05T09:00:00-05:00" },
      },
      required: ["content_id", "when"],
    },
    async execute(args, ctx) {
      const id = ids([args.content_id])[0];
      const when = new Date(String(args.when ?? ""));
      if (!id) throw new Error("Give the content_id from save_draft.");
      if (Number.isNaN(when.getTime())) throw new Error("The time is not a valid date and time.");
      if (when.getTime() < Date.now()) throw new Error("The time is in the past.");
      const { data, error } = await ctx.supabase
        .from("content_items")
        .update({ scheduled_for: when.toISOString(), updated_at: new Date().toISOString() })
        .eq("id", id)
        .eq("user_id", ctx.userId)
        .select("id, title");
      if (error) throw new Error(error.message);
      if (!data.length) throw new Error("You can only schedule your own pieces.");
      return { scheduled: true, title: data[0].title, when: when.toISOString(), link: "/calendar" };
    },
  },
  {
    name: "submit_for_review",
    label: "Send for approval",
    description:
      "Send the advisor's own drafts to the approvers: either the given content_ids, or every draft in a campaign. Only do this when the advisor asks to submit them.",
    parameters: {
      type: "object",
      properties: {
        content_ids: { type: "array", items: { type: "string" } },
        campaign_id: { type: "string" },
      },
    },
    async execute(args, ctx) {
      const contentIds = ids(args.content_ids);
      const campaignId = ids([args.campaign_id])[0];
      if (!contentIds.length && !campaignId) throw new Error("Give content_ids or a campaign_id.");
      let query = ctx.supabase
        .from("content_items")
        .update({ status: "in_review", review_note: null })
        .eq("user_id", ctx.userId)
        .eq("status", "draft");
      query = contentIds.length ? query.in("id", contentIds) : query.eq("campaign_id", campaignId);
      const { data, error } = await query.select("id, title");
      if (error) throw new Error(error.message);
      for (const item of data ?? []) {
        void audit(ctx.supabase, { actorId: ctx.userId, type: "content.submit", detail: { id: item.id, title: item.title, by: "assistant" } });
      }
      return { sent_for_approval: data?.length ?? 0, link: "/approvals" };
    },
  },
  {
    name: "list_review_queue",
    label: "Read the approval queue",
    description:
      "List pieces waiting for approval that this person can see: their own if they are an advisor, the whole team's if they approve content.",
    parameters: { type: "object", properties: {} },
    async execute(_args, ctx) {
      const { data, error } = await ctx.supabase
        .from("content_items")
        .select("id, title, channel, submitted_at, scheduled_for, campaigns(name)")
        .eq("status", "in_review")
        .order("submitted_at", { ascending: true })
        .limit(50);
      if (error) throw new Error(error.message);
      return (data ?? []).map((item) => ({
        id: item.id,
        title: item.title,
        channel: channelLabel(item.channel),
        campaign: (item.campaigns as unknown as { name: string } | null)?.name ?? null,
        submitted_at: item.submitted_at,
        scheduled_for: item.scheduled_for,
        link: `/library/${item.id}`,
      }));
    },
  },
  {
    name: "read_results",
    label: "Read results",
    description:
      "Read how posted pieces performed (reach, engagement, clicks and so on), optionally for a date range or one campaign, to report on results or plan what to do next.",
    parameters: {
      type: "object",
      properties: {
        from: { type: "string", description: "YYYY-MM-DD" },
        to: { type: "string", description: "YYYY-MM-DD" },
        campaign_id: { type: "string" },
      },
    },
    async execute(args, ctx) {
      const isDate = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v);
      const pieces = await loadPieces(ctx.supabase, {
        from: isDate(args.from) ? args.from : undefined,
        to: isDate(args.to) ? args.to : undefined,
        campaign: ids([args.campaign_id])[0],
      });
      if (!pieces.length) return "No posted pieces in that range yet.";
      return pieces.slice(0, 60).map((p) => ({
        title: p.title,
        channel: channelLabel(p.channel),
        posted_at: p.posted_at,
        campaign: p.campaign_name,
        results: p.metrics ?? "not entered yet",
      }));
    },
  },
];
