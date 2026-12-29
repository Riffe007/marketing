import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { hubOrigin } from "@/lib/origin";
import type { PublishSummary } from "@/lib/publisher";
import { getJsonSecret } from "@/lib/secrets";
import { PostError } from "@/lib/social/types";
import { collectMailchimpResults, mailchimpKey, sendWithMailchimp, syncMailchimpLists } from "./mailchimp";
import { renderNewsletter } from "./render";

const MAX_ATTEMPTS = 5;
/** Resend recognises a repeated request for 24 hours. After this long, asking again could send twice. */
const REPEAT_SAFE_MS = 23 * 60 * 60 * 1000;

type Piece = { id: string; channel: string; title: string; body: string; media_id: string | null; publish_attempts: number; mailing_lists: { name: string; external_id: string | null } | null };
type Batch = { content_item_id: string; number: number; attempts: number; generation: number; asked_at: string | null };
type Sender = { api_key: string; from: string; postal_address: string; reply_to?: string };

const PIECE = "id, channel, title, body, media_id, publish_attempts, mailing_lists(name, external_id)";

/** The connected Resend account, or why newsletters cannot be sent with it yet. */
export async function newsletterSender(client: SupabaseClient): Promise<Sender | string> {
  const [{ data: row }, secrets] = await Promise.all([
    client.from("integration_connections").select("config").eq("id", "resend").eq("enabled", true).eq("status", "approved").maybeSingle(),
    getJsonSecret("integration:resend"),
  ]);
  const config = (row?.config ?? {}) as Record<string, string>;
  if (!row || !secrets.api_key || !config.from) return "Email is not connected. An admin can connect Resend under Integrations.";
  if (!config.postal_address) return "SAVI's mailing address is missing. An admin can add it to Email (Resend) under Integrations; the law requires it in every newsletter.";
  return { api_key: secrets.api_key, from: config.from, postal_address: config.postal_address, reply_to: config.reply_to };
}

export const newsletterImage = (piece: { id: string; media_id: string | null }) => (piece.media_id ? `${hubOrigin()}/n/${piece.id}` : null);

/** One request to Resend. `sure` is false when it may have worked although no clear answer came. */
async function resend(sender: Sender, path: string, body: unknown, key?: string): Promise<{ ok: true } | { ok: false; sure: boolean; pause: boolean; fatal: boolean; reason: string }> {
  let res: Response;
  try {
    res = await fetch(`https://api.resend.com/${path}`, {
      method: "POST",
      headers: { Authorization: `Bearer ${sender.api_key}`, "Content-Type": "application/json", ...(key ? { "Idempotency-Key": key } : {}) },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(30_000),
    });
  } catch {
    return { ok: false, sure: false, pause: false, fatal: false, reason: "Resend could not be reached." };
  }
  if (res.ok) return { ok: true };
  const data = (await res.json().catch(() => ({}))) as { name?: string; message?: string };
  // The same key with different contents: the first request did go through.
  if (res.status === 409 && data.name === "invalid_idempotent_request") return { ok: true };
  return {
    ok: false,
    sure: res.status < 500 && res.status !== 409,
    // Out of quota or asked to slow down: nothing is wrong with the newsletter, so it waits.
    pause: res.status === 429,
    fatal: [400, 401, 403, 422].includes(res.status),
    reason: `Resend: ${(data.message ?? `error ${res.status}`).slice(0, 300)}`,
  };
}

/** Sends every approved newsletter whose time has come. Large lists carry on in the next run. */
export async function sendNewsletters(client: SupabaseClient, ms = 100_000): Promise<PublishSummary> {
  const deadline = Date.now() + ms;
  const summary: PublishSummary = { due: 0, sent: 0, failed: 0, gaveUp: 0 };
  const reasons = new Set<string>();
  const { data, error } = await client
    .from("content_items")
    .select("id, send_started_at, mailing_lists!inner(provider)")
    .eq("status", "approved")
    .is("publish_gave_up_at", null)
    .lte("scheduled_for", new Date().toISOString())
    .limit(100);
  if (error) throw new Error(error.message);
  const due = (data ?? []) as unknown as { id: string; send_started_at: string | null; mailing_lists: { provider: string } }[];
  if (!due.length) return summary;
  summary.due = due.length;

  if (due.some((d) => d.mailing_lists.provider === "mailchimp")) {
    const key = await mailchimpKey();
    if (!key) reasons.add("Mailchimp is not connected, so its newsletters are waiting.");
    else await sendMailchimp(client, key, summary);
  }

  const own = due.filter((d) => d.mailing_lists.provider === "hub");
  if (own.length) {
    const sender = await newsletterSender(client);
    if (typeof sender === "string") reasons.add(`Newsletters are waiting. ${sender}`);
    else {
      for (const piece of own.filter((d) => !d.send_started_at)) {
        const { error: startError } = await client.rpc("start_newsletter", { item: piece.id });
        if (startError) console.error("[newsletters] could not start", startError.message);
      }
      await sendBatches(client, sender, deadline, summary, reasons);
      await finish(client, summary);
    }
  }
  if (reasons.size) summary.reason = [...reasons].join(" ");
  return summary;
}

async function sendMailchimp(client: SupabaseClient, key: string, summary: PublishSummary) {
  const { data, error } = await client.rpc("claim_mailchimp_newsletters", { max_attempts: MAX_ATTEMPTS });
  if (error) throw new Error(error.message);
  for (const { id } of (data ?? []) as { id: string }[]) {
    const { data: row } = await client.from("content_items").select(PIECE).eq("id", id).single();
    const piece = row as unknown as Piece;
    try {
      const result = await sendWithMailchimp(client, key, piece, piece.mailing_lists!.external_id!, newsletterImage(piece));
      await markSent(client, piece, result);
      summary.sent++;
    } catch (error) {
      if (!(error instanceof PostError)) console.error("[newsletters] Mailchimp failed", error);
      const reason = error instanceof PostError ? error.message : "Sending failed.";
      const giveUp = (error instanceof PostError && error.final) || piece.publish_attempts >= MAX_ATTEMPTS;
      summary.failed++;
      if (giveUp) summary.gaveUp++;
      await recordFailure(client, piece, reason, giveUp);
    }
  }
}

async function sendBatches(client: SupabaseClient, sender: Sender, deadline: number, summary: PublishSummary, reasons: Set<string>) {
  while (Date.now() < deadline) {
    const { data, error } = await client.rpc("claim_newsletter_batch");
    if (error) throw new Error(error.message);
    const batch = (data as Batch[] | null)?.[0];
    if (!batch) return;
    const at = { content_item_id: batch.content_item_id, number: batch.number };
    const update = (values: Record<string, unknown>) => client.from("newsletter_batches").update(values).match(at);
    const setPeople = (state: string, ids: string[]) =>
      ids.length ? client.from("newsletter_recipients").update({ state }).in("id", ids) : Promise.resolve({ error: null });

    const [{ data: row }, { data: people, error: peopleError }] = await Promise.all([
      client.from("content_items").select(PIECE).eq("id", batch.content_item_id).single(),
      client.from("newsletter_recipients").select("id, contacts(email, first_name, status, token)").match({ content_item_id: at.content_item_id, batch: at.number }).eq("state", "waiting").order("id"),
    ]);
    if (peopleError || !row) throw new Error(peopleError?.message ?? "The newsletter could not be read.");
    const piece = row as unknown as Piece;
    const all = (people ?? []) as unknown as { id: string; contacts: { email: string; first_name: string | null; status: string; token: string } | null }[];

    if (batch.asked_at && Date.now() - Date.parse(batch.asked_at) > REPEAT_SAFE_MS) {
      await setPeople("failed", all.map((p) => p.id));
      await update({ state: "failed", error: "Resend never confirmed this batch, so it was not sent again." });
      continue;
    }
    // Anyone who opted out since sending started is left out. If this batch may already have gone,
    // it is repeated exactly, so Resend can recognise it.
    const wanted = all.filter((p) => p.contacts && (batch.asked_at || p.contacts.status === "subscribed"));
    await setPeople("skipped", all.filter((p) => !wanted.includes(p)).map((p) => p.id));
    if (!wanted.length) {
      await update({ state: "sent", error: null });
      continue;
    }

    const emails = wanted.map(({ id, contacts: person }) => {
      const link = `${hubOrigin()}/u/${person!.token}?r=${id}`;
      const email = renderNewsletter({
        piece, imageUrl: newsletterImage(piece), imageAlt: piece.title,
        firstName: person!.first_name || "there",
        reason: `You are receiving this because you are on SAVI's "${piece.mailing_lists?.name ?? "newsletter"}" list.`,
        address: sender.postal_address, unsubscribeUrl: link,
      });
      return {
        from: sender.from, to: [person!.email], ...email, ...(sender.reply_to ? { reply_to: sender.reply_to } : {}),
        headers: { "List-Unsubscribe": `<${link}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" },
        tags: [{ name: "recipient", value: id }],
      };
    });
    const { error: askError } = await update({ asked_at: batch.asked_at ?? new Date().toISOString() });
    if (askError) throw new Error(askError.message);
    const result = await resend(sender, "emails/batch", emails, `newsletter/${at.content_item_id}/${at.number}/${batch.generation}`);
    if (result.ok) {
      await setPeople("sent", wanted.map((p) => p.id));
      await update({ state: "sent", error: null });
      continue;
    }

    await update({ error: result.reason, ...(result.sure && !batch.asked_at ? { asked_at: null, generation: batch.generation + 1 } : {}) });
    if (result.pause) {
      reasons.add(`${result.reason} The rest of the newsletter will follow.`);
      return;
    }
    summary.failed++;
    if (result.fatal || batch.attempts >= MAX_ATTEMPTS) {
      summary.gaveUp++;
      // Rescheduling the piece carries on from here, with a fresh set of attempts.
      await client.from("newsletter_batches").update({ attempts: 0, claimed_at: null }).eq("content_item_id", piece.id).eq("state", "waiting");
      await recordFailure(client, piece, result.reason, true);
    }
  }
}

type Progress = { recipients: number; waiting: number; sent: number; skipped: number; failed: number };

/** Marks newsletters posted once no batch is waiting. */
async function finish(client: SupabaseClient, summary: PublishSummary) {
  const { data } = await client.from("content_items").select(PIECE).eq("status", "approved").not("send_started_at", "is", null).not("list_id", "is", null);
  for (const piece of (data ?? []) as unknown as Piece[]) {
    const { data: rows, error } = await client.rpc("newsletter_progress", { item: piece.id });
    const p = (rows as Progress[] | null)?.[0];
    if (error || !p || p.waiting) continue;
    if (!p.recipients) {
      await recordFailure(client, piece, "Nobody on this mailing list is subscribed, so there was no one to send it to.", true);
      await client.from("content_items").update({ send_started_at: null }).eq("id", piece.id);
      summary.gaveUp++;
      continue;
    }
    const extra = [p.skipped && `${p.skipped} had unsubscribed`, p.failed && `${p.failed} may not have received it`].filter(Boolean);
    await markSent(client, piece, `Sent to ${p.sent} ${p.sent === 1 ? "person" : "people"}${extra.length ? ` (${extra.join(", ")})` : ""}.`);
    summary.sent++;
  }
}

async function markSent(client: SupabaseClient, piece: Piece, result: string) {
  const { error } = await client
    .from("content_items")
    .update({ status: "posted", posted_at: new Date().toISOString(), publish_result: result, publish_claimed_at: null })
    .eq("id", piece.id)
    .eq("status", "approved");
  if (error) throw new Error(error.message);
  await client.from("publish_log").insert({ content_item_id: piece.id, channel: piece.channel, ok: true, detail: result });
}

async function recordFailure(client: SupabaseClient, piece: Piece, reason: string, giveUp: boolean) {
  await client.from("publish_log").insert({ content_item_id: piece.id, channel: piece.channel, ok: false, detail: reason });
  const { error } = await client
    .from("content_items")
    .update({ publish_result: reason, ...(giveUp ? { publish_claimed_at: null, publish_gave_up_at: new Date().toISOString() } : {}) })
    .eq("id", piece.id);
  if (error) console.error("[newsletters] could not record a failure", error.message);
}

/** A single test copy, marked as one. Returns why it could not be sent, or null. */
export async function sendTestCopy(client: SupabaseClient, piece: { channel: string; title: string; body: string }, imageUrl: string | null, to: string): Promise<string | null> {
  const sender = await newsletterSender(client);
  if (typeof sender === "string") return sender;
  const email = renderNewsletter({
    piece, imageUrl, imageAlt: piece.title, firstName: "there", reason: "This is a test copy from the Marketing Hub.",
    address: sender.postal_address, unsubscribeUrl: `${hubOrigin()}/u/test`,
  });
  const result = await resend(sender, "emails", { from: sender.from, to: [to], ...email, subject: `[Test] ${email.subject}` });
  return result.ok ? null : result.reason;
}

/** Results for the last 30 days of newsletters, and fresh Mailchimp audience sizes twice a day. */
export async function collectNewsletterResults(client: SupabaseClient) {
  const { data: updated, error } = await client.rpc("refresh_newsletter_metrics");
  if (error) throw new Error(error.message);
  const mailchimp = await collectMailchimpResults(client);
  const now = new Date();
  if (now.getUTCHours() % 12 === 0 && now.getUTCMinutes() < 10 && (await mailchimpKey())) await syncMailchimpLists(client);
  return { updated: Number(updated ?? 0) + mailchimp };
}
