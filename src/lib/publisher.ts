import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { MEDIA_BUCKET } from "@/lib/media";
import { sendNewsletters } from "@/lib/newsletters/send";
import { safeFetch } from "@/lib/safe-fetch";
import { getJsonSecret } from "@/lib/secrets";
import { postDirect, socialRoutes } from "@/lib/social";
import { PostError } from "@/lib/social/types";

export type PublishSummary = { due: number; sent: number; failed: number; gaveUp: number; reason?: string };

/** Attempts per piece before the scheduler stops trying and tells the approvers. */
export const MAX_PUBLISH_ATTEMPTS = 5;

type Claimed = {
  id: string;
  channel: string;
  title: string;
  body: string;
  scheduled_for: string;
  campaign_id: string | null;
  user_id: string;
  media_id: string | null;
  revision: number;
  publish_attempts: number;
};

/**
 * Sends out content whose time has come. It only ever considers items that an
 * approver has approved (status "approved", which the database will not grant
 * to anyone else) and that have a scheduled time in the past.
 *
 * Each piece is claimed in the database before it is sent (claim_due_content), so two runs
 * at once (the timer and "Send what is due now") never send the same piece twice. The piece's
 * id and revision go with it as `idempotency_key`, so the automation receiving it can ignore
 * a repeat. After MAX_PUBLISH_ATTEMPTS failures the scheduler gives up on a piece; the
 * approvers are told by email (see notifications.ts) and can reschedule it to try again.
 *
 * Pieces with a mailing list are sent to it (see newsletters/send.ts).
 * Facebook, Instagram, LinkedIn and X are posted to directly once an admin has signed in to them.
 * Everything else goes through the connected webhook automation (Zapier, Make, a posting
 * service), which receives the channel and routes it to the right place.
 * `client` must be the service-role client: this runs with no one signed in.
 */
export async function publishDue(client: SupabaseClient): Promise<PublishSummary> {
  // Newsletters have their own path; trouble with one must not hold up the other.
  const newsletters = await sendNewsletters(client).catch((error): PublishSummary => {
    console.error("[publisher] newsletters failed", error);
    return { due: 0, sent: 0, failed: 1, gaveUp: 0, reason: "Newsletters could not be sent this time; see the server log." };
  });
  const posts = await publishPosts(client);
  return {
    due: posts.due + newsletters.due,
    sent: posts.sent + newsletters.sent,
    failed: posts.failed + newsletters.failed,
    gaveUp: posts.gaveUp + newsletters.gaveUp,
    reason: [posts.reason, newsletters.reason].filter(Boolean).join(" ") || undefined,
  };
}

async function publishPosts(client: SupabaseClient): Promise<PublishSummary> {
  const { data: connections } = await client.from("integration_connections").select("id").eq("enabled", true).eq("status", "approved");
  const connectedIds = (connections ?? []).map((c) => c.id as string);
  const secrets: Record<string, string> = connectedIds.includes("webhook") ? await getJsonSecret("integration:webhook") : {};
  const routes = await socialRoutes(connectedIds);
  if (!secrets.url && !routes.size) {
    const { count } = await client
      .from("content_items")
      .select("id", { count: "exact", head: true })
      .eq("status", "approved")
      .is("list_id", null)
      .is("publish_gave_up_at", null)
      .lte("scheduled_for", new Date().toISOString());
    return {
      due: count ?? 0,
      sent: 0,
      failed: 0,
      gaveUp: 0,
      reason: count ? "No social account or publishing automation is connected, so nothing was sent." : undefined,
    };
  }

  const { data, error } = await client.rpc("claim_due_content", {
    max_items: 25,
    max_attempts: MAX_PUBLISH_ATTEMPTS,
    // Without an automation, pieces for other channels keep waiting.
    only_channels: secrets.url ? null : [...routes.keys()],
  });
  if (error) throw new Error(`Could not pick up due content: ${error.message}`);
  const due = (data ?? []) as Claimed[];
  if (!due.length) return { due: 0, sent: 0, failed: 0, gaveUp: 0 };

  const [campaigns, authors] = await Promise.all([
    lookup(client, "campaigns", "id, name", due.map((d) => d.campaign_id)),
    lookup(client, "profiles", "id, full_name", due.map((d) => d.user_id)),
  ]);

  // Sent side by side, so one slow reply cannot push the batch past the time limit.
  let sent = 0;
  let failed = 0;
  let gaveUp = 0;
  await Promise.all(
    due.map(async (item) => {
      let result: string;
      let ok = false;
      let final = false;
      const route = routes.get(item.channel);
      if (route) {
        try {
          const post = await postDirect(client, route, item);
          ok = true;
          result = `Posted to ${post.name}.`;
          await check(
            client.from("social_posts").upsert({
              content_item_id: item.id, platform: route.platform, external_id: post.id, posted_at: new Date().toISOString(), checked_at: null, check_error: null,
            }),
            "recording where a piece was posted",
          );
        } catch (error) {
          result = error instanceof PostError ? error.message : "Posting failed.";
          final = error instanceof PostError && error.final;
          if (!(error instanceof PostError)) console.error("[publisher] posting failed", error);
        }
      } else try {
        const res = await safeFetch(secrets.url, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...(secrets.secret ? { "X-Webhook-Secret": secrets.secret } : {}),
          },
          body: JSON.stringify({
            id: item.id,
            idempotency_key: `${item.id}:${item.revision}`,
            channel: item.channel,
            title: item.title,
            body: item.body,
            scheduled_for: item.scheduled_for,
            campaign: campaigns.get(item.campaign_id ?? "")?.name ?? null,
            author: authors.get(item.user_id)?.full_name ?? null,
            image_url: await imageUrl(client, item.media_id),
          }),
          signal: AbortSignal.timeout(20_000),
        });
        ok = res.ok;
        result = ok ? "Sent to the publishing automation." : `The automation answered with an error (${res.status}).`;
      } catch (error) {
        result = error instanceof Error ? error.message : "Sending failed.";
      }

      await check(
        client.from("publish_log").insert({ content_item_id: item.id, channel: item.channel, ok, detail: result }),
        "publish log",
      );

      if (ok) {
        sent++;
        await check(
          client
            .from("content_items")
            .update({ status: "posted", posted_at: new Date().toISOString(), publish_result: result, publish_claimed_at: null })
            .eq("id", item.id)
            .eq("status", "approved"),
          "marking a piece posted",
        );
        return;
      }

      // Released so the next run tries again, unless it has had all its attempts.
      failed++;
      const givingUp = final || item.publish_attempts >= MAX_PUBLISH_ATTEMPTS;
      if (givingUp) gaveUp++;
      await check(
        client
          .from("content_items")
          .update({
            publish_result: final ? result : givingUp ? `Stopped after ${item.publish_attempts} attempts. Last error: ${result}` : result,
            publish_claimed_at: null,
            ...(givingUp ? { publish_gave_up_at: new Date().toISOString() } : {}),
          })
          .eq("id", item.id),
        "recording a failed send",
      );
    }),
  );
  return { due: due.length, sent, failed, gaveUp };
}

/** A link the automation can download the piece's image from, valid for a day. */
async function imageUrl(client: SupabaseClient, mediaId: string | null) {
  if (!mediaId) return null;
  const { data: media } = await client.from("media_items").select("storage_path").eq("id", mediaId).maybeSingle();
  if (!media?.storage_path) return null;
  const { data } = await client.storage.from(MEDIA_BUCKET).createSignedUrl(media.storage_path, 24 * 60 * 60);
  return data?.signedUrl ?? null;
}

async function lookup(client: SupabaseClient, table: string, columns: string, ids: (string | null)[]) {
  const wanted = [...new Set(ids.filter((id): id is string => Boolean(id)))];
  const map = new Map<string, Record<string, string | null>>();
  if (!wanted.length) return map;
  const { data } = await client.from(table).select(columns).in("id", wanted);
  for (const row of (data ?? []) as unknown as Record<string, string | null>[]) map.set(row.id as string, row);
  return map;
}

/** Supabase reports failures in its result rather than by throwing; log them so they are seen. */
async function check(query: PromiseLike<{ error: { message: string } | null }>, what: string) {
  const { error } = await query;
  if (error) console.error(`[publisher] ${what} failed: ${error.message}`);
}
