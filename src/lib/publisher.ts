import type { SupabaseClient } from "@supabase/supabase-js";
import { getJsonSecret } from "@/lib/secrets";

export type PublishSummary = { due: number; sent: number; failed: number; reason?: string };

/**
 * Sends out content whose time has come. It only ever considers items that an
 * approver has approved (status "approved", which the database will not grant
 * to anyone else) and that have a scheduled time in the past.
 *
 * Delivery goes through the connected webhook automation (Zapier, Make, a
 * posting service), which receives the channel and routes it to the right place.
 * `client` must be the service-role client: this runs with no one signed in.
 */
export async function publishDue(client: SupabaseClient): Promise<PublishSummary> {
  const { data: due } = await client
    .from("content_items")
    .select("id, channel, title, body, scheduled_for, campaign_id, user_id, campaigns(name), profiles!content_items_user_id_fkey(full_name, email)")
    .eq("status", "approved")
    .not("approved_at", "is", null)
    .lte("scheduled_for", new Date().toISOString())
    .order("scheduled_for")
    .limit(25);
  if (!due?.length) return { due: 0, sent: 0, failed: 0 };

  const { data: connection } = await client
    .from("integration_connections")
    .select("id")
    .eq("id", "webhook")
    .eq("enabled", true)
    .maybeSingle();
  const secrets = await getJsonSecret("integration:webhook");
  if (!connection || !secrets.url) {
    return { due: due.length, sent: 0, failed: 0, reason: "No webhook automation is connected, so nothing was sent." };
  }

  // Sent side by side, so one slow reply cannot push the batch past the time limit.
  let sent = 0;
  let failed = 0;
  await Promise.all(
    due.map(async (item) => {
      let result: string;
      let ok = false;
      try {
        const res = await fetch(secrets.url, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...(secrets.secret ? { "X-Webhook-Secret": secrets.secret } : {}),
          },
          body: JSON.stringify({
            id: item.id,
            channel: item.channel,
            title: item.title,
            body: item.body,
            scheduled_for: item.scheduled_for,
            campaign: (item.campaigns as unknown as { name: string } | null)?.name ?? null,
            author: (item.profiles as unknown as { full_name: string | null; email: string } | null)?.full_name ?? null,
          }),
          signal: AbortSignal.timeout(20_000),
        });
        ok = res.ok;
        result = ok ? "Sent to the publishing automation." : `The automation answered with an error (${res.status}).`;
      } catch (error) {
        result = error instanceof Error ? error.message : "Sending failed.";
      }

      await client.from("publish_log").insert({ content_item_id: item.id, channel: item.channel, ok, detail: result });

      if (ok) {
        sent++;
        await client
          .from("content_items")
          .update({ status: "posted", posted_at: new Date().toISOString(), publish_result: result })
          .eq("id", item.id)
          .eq("status", "approved");
      } else {
        // Left as approved so the next run tries again.
        failed++;
        await client.from("content_items").update({ publish_result: result }).eq("id", item.id);
      }
    }),
  );
  return { due: due.length, sent, failed };
}
