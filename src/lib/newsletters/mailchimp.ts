import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getJsonSecret } from "@/lib/secrets";
import { PostError, call } from "@/lib/social/types";
import { renderNewsletter } from "./render";

/** One call to Mailchimp. The key's ending says which of its servers holds the account. */
async function api(key: string, path: string, method = "GET", body?: unknown) {
  const { data } = await call("Mailchimp", `https://${key.split("-").pop()}.api.mailchimp.com/3.0/${path}`, {
    method,
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return data;
}

export const mailchimpKey = async () => (await getJsonSecret("integration:mailchimp")).api_key as string | undefined;

export async function mailchimpAccount(key: string) {
  return String((await api(key, "?fields=account_name")).account_name || "Mailchimp");
}

/** Copies the names and sizes of SAVI's Mailchimp audiences, so they can be chosen as mailing lists. */
export async function syncMailchimpLists(client: SupabaseClient): Promise<number> {
  const key = await mailchimpKey();
  if (!key) throw new PostError("Mailchimp is not connected.");
  const data = await api(key, "lists?count=200&fields=lists.id,lists.name,lists.stats.member_count");
  const lists = (data.lists ?? []) as { id: string; name: string; stats?: { member_count?: number } }[];
  if (!lists.length) return 0;
  const { error } = await client.from("mailing_lists").upsert(
    lists.map((l) => ({ provider: "mailchimp", external_id: l.id, name: l.name.trim().slice(0, 120) || "Mailchimp audience", external_count: l.stats?.member_count ?? 0 })),
    { onConflict: "provider,external_id" },
  );
  if (error) throw new Error(error.message);
  return lists.length;
}

/** Everyone who unsubscribed in Mailchimp, or whose address stopped working, kept off the hub's own lists. */
export async function importMailchimpOptOuts(client: SupabaseClient): Promise<number> {
  const key = await mailchimpKey();
  if (!key) throw new PostError("Mailchimp is not connected.");
  const { lists = [] } = (await api(key, "lists?count=200&fields=lists.id")) as { lists?: { id: string }[] };
  let count = 0;
  for (const list of lists) {
    for (const [theirs, ours] of [["unsubscribed", "unsubscribed"], ["cleaned", "bounced"]]) {
      for (let offset = 0; ; offset += 1000) {
        const page = (await api(key, `lists/${list.id}/members?status=${theirs}&count=1000&offset=${offset}&fields=members.email_address`)) as { members?: { email_address: string }[] };
        const emails = (page.members ?? []).map((m) => m.email_address);
        if (!emails.length) break;
        const { data, error } = await client.rpc("import_opt_outs", { emails, wanted: ours });
        if (error) throw new Error(error.message);
        count += Number(data ?? 0);
        if (emails.length < 1000) break;
      }
    }
  }
  return count;
}

type Piece = { id: string; channel: string; title: string; body: string };
type Campaign = { status?: string; emails_sent?: number };

/** Mailchimp's own words for "this has gone, or is going". */
const GONE = ["sent", "sending", "schedule", "canceling", "canceled", "archived"];

/**
 * Sends a piece to a Mailchimp audience. The campaign Mailchimp makes for it is remembered before
 * anything is sent, and looked up again on every retry, so it can never go out twice.
 */
export async function sendWithMailchimp(client: SupabaseClient, key: string, piece: Piece, audience: string, imageUrl: string | null): Promise<string> {
  const { data: earlier } = await client.from("social_posts").select("external_id").eq("content_item_id", piece.id).eq("platform", "mailchimp").maybeSingle();
  let id = earlier?.external_id as string | undefined;
  const status = async () => String(((await api(key, `campaigns/${id}?fields=status`)) as Campaign).status ?? "");
  if (id) {
    try {
      if (GONE.includes(await status())) return "Sent with Mailchimp.";
    } catch (error) {
      // Someone deleted the unsent campaign in Mailchimp, so a new one is made.
      if (!(error instanceof PostError && error.status === 404)) throw error;
      id = undefined;
    }
  }

  const email = renderNewsletter({
    piece,
    imageUrl,
    imageAlt: piece.title,
    firstName: "*|IF:FNAME|**|FNAME|**|ELSE:|*there*|END:IF|*",
    reason: "*|LIST:DESCRIPTION|*",
    address: "*|LIST:ADDRESS|*",
    unsubscribeUrl: "*|UNSUB|*",
    mergeTags: true,
  });
  const list = await api(key, `lists/${audience}?fields=campaign_defaults`);
  const from = (list.campaign_defaults ?? {}) as { from_name?: string; from_email?: string };
  if (!from.from_email || !from.from_name) {
    throw new PostError("In Mailchimp, set this audience's default From name and email address, then schedule this again.", true);
  }
  const settings = { subject_line: email.subject.slice(0, 150), title: `${piece.title.slice(0, 80)} (Marketing Hub)`, from_name: from.from_name, reply_to: from.from_email };
  if (id) {
    await api(key, `campaigns/${id}`, "PATCH", { recipients: { list_id: audience }, settings });
  } else {
    const made = await api(key, "campaigns", "POST", { type: "regular", recipients: { list_id: audience }, settings });
    id = String(made.id);
    const { error } = await client
      .from("social_posts")
      .upsert({ content_item_id: piece.id, platform: "mailchimp", external_id: id, posted_at: new Date().toISOString(), checked_at: null, check_error: null });
    if (error) throw new Error(error.message);
  }
  await api(key, `campaigns/${id}/content`, "PUT", { html: email.html });
  try {
    await api(key, `campaigns/${id}/actions/send`, "POST");
  } catch (error) {
    // No clear answer, or a refusal: Mailchimp itself says whether it went.
    const now = await status().catch(() => "");
    if (!GONE.includes(now)) throw error;
  }
  return "Sent with Mailchimp.";
}

/** Brings back results for newsletters sent in the last 30 days, each at most every six hours. */
export async function collectMailchimpResults(client: SupabaseClient): Promise<number> {
  const hours = (n: number) => new Date(Date.now() - n * 60 * 60 * 1000).toISOString();
  const { data: posts } = await client
    .from("social_posts")
    .select("content_item_id, external_id, content_items!inner(status)")
    .eq("platform", "mailchimp")
    .eq("content_items.status", "posted")
    .gte("posted_at", hours(30 * 24))
    .or(`checked_at.is.null,checked_at.lt.${hours(6)}`)
    .limit(20);
  const key = posts?.length ? await mailchimpKey() : undefined;
  if (!key) return 0;
  let updated = 0;
  for (const post of posts ?? []) {
    const now = new Date().toISOString();
    let problem: string | null = null;
    try {
      const metrics = toResults(await api(key, `reports/${post.external_id}`));
      const { error } = await client.from("content_metrics").upsert({ content_item_id: post.content_item_id, ...metrics, source: "Mailchimp", updated_at: now });
      if (error) throw new Error(error.message);
      updated++;
    } catch (error) {
      problem = error instanceof Error ? error.message : "Results could not be read.";
    }
    await client.from("social_posts").update({ checked_at: now, check_error: problem }).eq("content_item_id", post.content_item_id);
  }
  return updated;
}

/** People, not totals: someone who opens an email three times counts once. */
export function toResults(report: Record<string, unknown>) {
  const r = report as {
    emails_sent?: number;
    unsubscribed?: number;
    bounces?: Record<string, number>;
    opens?: { unique_opens?: number };
    clicks?: { unique_subscriber_clicks?: number };
  };
  const bounced = (r.bounces?.hard_bounces ?? 0) + (r.bounces?.soft_bounces ?? 0) + (r.bounces?.syntax_errors ?? 0);
  return {
    delivered: Math.max(0, (r.emails_sent ?? 0) - bounced),
    opens: r.opens?.unique_opens ?? 0,
    clicks: r.clicks?.unique_subscriber_clicks ?? 0,
    unsubscribes: r.unsubscribed ?? 0,
  };
}
