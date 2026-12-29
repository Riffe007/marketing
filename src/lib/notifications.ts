import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { hubEmailHtml, sendHubEmail } from "@/lib/email";
import { findInsights } from "@/lib/insights";
import { loadCampaignBoard } from "@/lib/monitoring";
import { hubOrigin } from "@/lib/origin";
import { loadReminders } from "@/lib/reminders";
import { loadBenchmarks, loadPieces } from "@/lib/report-data";
import { reach, total } from "@/lib/reports";

/**
 * Emails the people who need to act, from the scheduler's timer:
 *  - approvers, when something new is waiting in the approvals inbox;
 *  - approvers and admins, when a piece could not be sent after every attempt, an automation
 *    failed for good, or nothing can be sent because no publishing automation is connected;
 *  - approvers and admins, when a campaign becomes At risk (again at most weekly while it stays so);
 *  - admins, weekly, while a sign-in or key is about to end or has ended;
 *  - approvers and admins, every Monday morning: last week's results, campaigns that need
 *    attention and what stands out.
 *
 * Each notice covers what happened since the last one (kept in notification_marks), so an item
 * is mentioned once, however often the timer runs. Sending uses Resend (Integrations); while it
 * is not connected nothing is sent and the marks stay put, so the first email after connecting
 * covers what was missed. The very first run only sets the marks, so nobody is emailed the
 * hub's whole history. Never throws.
 * `client` must be the service-role client.
 */
export async function sendNotifications(client: SupabaseClient, publishingBlocked?: string) {
  try {
    await notifyReviewers(client);
    await notifyProblems(client, publishingBlocked);
    await notifyCampaignRisks(client);
    await remindAdmins(client);
    await sendWeeklyDigest(client);
  } catch (error) {
    console.error("[notifications] failed", error);
  }
}

const MAX_LINES = 15;

async function notifyReviewers(client: SupabaseClient) {
  const since = await mark(client, "review");
  if (!since) return;
  const now = new Date().toISOString();

  const [{ data: content }, { data: sites }] = await Promise.all([
    client
      .from("content_items")
      .select("title, channel, submitted_at")
      .eq("status", "in_review")
      .gt("submitted_at", since)
      .order("submitted_at")
      .limit(100),
    client.from("sites").select("name, updated_at").eq("status", "in_review").gt("updated_at", since).limit(50),
  ]);
  const lines = [
    ...(content ?? []).map((c) => `${c.title} (${c.channel})`),
    ...(sites ?? []).map((s) => `Web page: ${s.name}`),
  ];
  if (!lines.length) return setMark(client, "review", now);

  const sent = await emailRoles(client, ["manager", "board", "admin"], {
    subject: `${lines.length} new ${lines.length === 1 ? "item needs" : "items need"} your approval`,
    heading: "Waiting for your approval",
    intro: `${lines.length === 1 ? "This was" : "These were"} sent for approval in the Marketing Hub. Nothing goes out until an approver signs it off.`,
    lines,
    button: "Open approvals",
    path: "/approvals",
  });
  if (sent) await setMark(client, "review", now);
}

async function notifyProblems(client: SupabaseClient, publishingBlocked?: string) {
  const since = await mark(client, "problems");
  if (!since) return;
  const now = new Date().toISOString();

  const [{ data: stuck }, { data: runs }] = await Promise.all([
    client
      .from("content_items")
      .select("title, channel, publish_result")
      .gt("publish_gave_up_at", since)
      .order("publish_gave_up_at")
      .limit(50),
    client
      .from("automation_runs")
      .select("error, attempts, automations(name)")
      .eq("status", "failed")
      .gte("attempts", 3)
      .gt("at", since)
      .limit(50),
  ]);
  const lines = [
    ...(stuck ?? []).map((c) => `Not sent: ${c.title} (${c.channel}). ${c.publish_result ?? ""}`.trim()),
    ...(runs ?? []).map(
      (r) => `Automation failed: ${(r.automations as unknown as { name: string } | null)?.name ?? "an automation"}. ${r.error ?? ""}`.trim(),
    ),
  ];
  // Said once a day at most, so a missing connection is not repeated every ten minutes.
  if (publishingBlocked && Date.now() - new Date(since).getTime() > 24 * 60 * 60 * 1000) {
    lines.unshift(`Approved content is due but was not sent: ${publishingBlocked}`);
  }
  if (!lines.length) return;

  const sent = await emailRoles(client, ["manager", "board", "admin"], {
    subject: "Something in the Marketing Hub needs attention",
    heading: "Needs attention",
    intro: "The hub could not finish the following on its own.",
    lines,
    button: "Open the calendar",
    path: "/calendar",
  });
  if (sent) await setMark(client, "problems", now);
}

const DAY = 24 * 60 * 60 * 1000;
const RISK_REPEAT_DAYS = 7;

/** Campaigns that have become At risk, each mentioned again only after a week if it stays so. */
async function notifyCampaignRisks(client: SupabaseClient) {
  const now = Date.now();
  const atRisk = (await loadCampaignBoard(client, now)).filter((c) => c.health === "at_risk");
  if (!atRisk.length) return;

  // One mark per campaign: when it was last mentioned.
  const kinds = atRisk.map((c) => `campaign-risk:${c.id}`);
  const { data: marks } = await client.from("notification_marks").select("kind, sent_up_to").in("kind", kinds);
  const last = new Map((marks ?? []).map((m) => [m.kind as string, Date.parse(m.sent_up_to as string)]));
  const due = atRisk.filter((c) => now - (last.get(`campaign-risk:${c.id}`) ?? 0) > RISK_REPEAT_DAYS * DAY);
  if (!due.length) return;

  const sent = await emailRoles(client, ["manager", "board", "admin"], {
    subject: due.length === 1 ? `Campaign at risk: ${due[0].name}` : `${due.length} campaigns are at risk`,
    heading: "Campaigns at risk",
    intro: "These campaigns need someone to step in. Each line says why; the campaign page says what to do next.",
    lines: due.map((c) => `${c.name}: ${c.issues.filter((i) => i.severity === "at_risk").map((i) => i.text).join("; ")}.`),
    button: due.length === 1 ? "Open the campaign" : "Open the command center",
    path: due.length === 1 ? `/campaigns/${due[0].id}` : "/",
  });
  if (!sent) return;
  const at = new Date(now).toISOString();
  const { error } = await client.from("notification_marks").upsert(due.map((c) => ({ kind: `campaign-risk:${c.id}`, sent_up_to: at })));
  if (error) console.error("[notifications] could not save progress", error.message);
}

/** Sign-ins and keys that end soon, so a connection never stops without warning. */
async function remindAdmins(client: SupabaseClient) {
  const now = Date.now();
  const due = await loadReminders(client, now);
  if (!due.length) return;
  const { data: last } = await client.from("notification_marks").select("sent_up_to").eq("kind", "reminders").maybeSingle();
  if (last && now - Date.parse(last.sent_up_to as string) < 7 * DAY) return;
  const sent = await emailRoles(client, ["admin"], {
    subject: "A Marketing Hub connection needs renewing",
    heading: "Connections to renew",
    intro: "Renewing takes a few minutes and needs no code. Until it is done, posts or newsletters may stop.",
    lines: due.map((r) => r.text),
    button: "Open the setup guide",
    path: "/setup",
  });
  if (sent) await setMark(client, "reminders", new Date(now).toISOString());
}

/**
 * The most recent Monday 8:00 in US Eastern time at or before `now` (the hub's working
 * time zone). The digest goes out on the first scheduler run after it.
 */
export function weeklyDigestDue(now: number): number {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", weekday: "short", hour: "numeric", minute: "numeric", hourCycle: "h23" })
      .formatToParts(new Date(now))
      .map((p) => [p.type, p.value]),
  );
  const weekday = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].indexOf(parts.weekday);
  const minutesIntoDay = Number(parts.hour) * 60 + Number(parts.minute);
  const daysBack = weekday === 0 && minutesIntoDay < 8 * 60 ? 7 : weekday;
  const subMinute = new Date(now).getUTCSeconds() * 1000 + new Date(now).getUTCMilliseconds();
  return now - daysBack * DAY - (minutesIntoDay - 8 * 60) * 60 * 1000 - subMinute;
}

/** Monday's summary for leaders: the week's results against the week before, and what stands out. */
async function sendWeeklyDigest(client: SupabaseClient) {
  const since = await mark(client, "weekly");
  if (!since) return;
  const now = Date.now();
  if (Date.parse(since) >= weeklyDigestDue(now)) return;

  const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);
  const [current, previous, benchmarks, campaigns] = await Promise.all([
    loadPieces(client, { from: day(now - 7 * DAY) }),
    loadPieces(client, { from: day(now - 14 * DAY), to: day(now - 8 * DAY) }),
    loadBenchmarks(client),
    loadCampaignBoard(client, now),
  ]);
  const cur = total(current);
  const prev = total(previous);
  const change = (a: number, b: number) => (b > 0 ? ` (${a >= b ? "+" : ""}${Math.round(((a - b) / b) * 100)}% on the week before)` : "");
  const num = (n: number) => n.toLocaleString("en-US");

  const lines = [
    `Posted: ${current.length} pieces, ${current.filter((p) => p.metrics).length} with results recorded.`,
    `People reached: ${num(reach(cur))}${change(reach(cur), reach(prev))}.`,
    `Clicks: ${num(cur.clicks)}${change(cur.clicks, prev.clicks)}. Sign-ups: ${num(cur.conversions)}${change(cur.conversions, prev.conversions)}.`,
    ...(cur.spend > 0 ? [`Spend: $${cur.spend.toFixed(2)}.`] : []),
    ...campaigns
      .filter((c) => c.health === "at_risk" || c.health === "attention")
      .slice(0, 5)
      .map((c) => `${c.health === "at_risk" ? "At risk" : "Needs attention"}: ${c.name}. ${c.issues[0]?.text ?? ""}`.trim()),
    // Campaign findings repeat the lines above, so only the others are added.
    ...findInsights({ current, previous, benchmarks, campaigns, days: 7, now })
      .filter((f) => !f.id.startsWith("campaign-"))
      .slice(0, 4)
      .map((f) => `${f.title}. ${f.detail}`),
  ];

  const sent = await emailRoles(client, ["manager", "board", "admin"], {
    subject: "Your weekly marketing summary",
    heading: "Last week in the Marketing Hub",
    intro: "Results from the last 7 days, the campaigns that need attention and what stands out.",
    lines,
    button: "Open the command center",
    path: "/?days=7",
  });
  if (sent) await setMark(client, "weekly", new Date(now).toISOString());
}

/** The time the last notice of this kind covered, or null on the very first run (which sets it). */
async function mark(client: SupabaseClient, kind: string): Promise<string | null> {
  const { data } = await client.from("notification_marks").select("sent_up_to").eq("kind", kind).maybeSingle();
  if (data) return data.sent_up_to as string;
  await setMark(client, kind, new Date().toISOString());
  return null;
}

async function setMark(client: SupabaseClient, kind: string, at: string) {
  const { error } = await client.from("notification_marks").upsert({ kind, sent_up_to: at });
  if (error) console.error("[notifications] could not save progress", error.message);
}

async function emailRoles(
  client: SupabaseClient,
  roles: string[],
  notice: { subject: string; heading: string; intro: string; lines: string[]; button: string; path: string },
): Promise<boolean> {
  const { data: people } = await client.from("profiles").select("email").eq("active", true).in("role", roles);
  if (!people?.length) return true;

  const shown = notice.lines.slice(0, MAX_LINES);
  const more = notice.lines.length - shown.length;
  const list = [...shown.map((l) => `• ${l.slice(0, 300)}`), ...(more > 0 ? [`…and ${more} more.`] : [])];
  const url = `${hubOrigin()}${notice.path}`;
  const footnote = "You get this because you are an approver in SAVI's Marketing Hub.";

  let anySent = false;
  for (const person of people) {
    const result = await sendHubEmail({
      to: person.email as string,
      subject: notice.subject,
      text: `${notice.intro}\n\n${list.join("\n")}\n\n${url}\n\n${footnote}`,
      html: hubEmailHtml({ heading: notice.heading, paragraphs: [notice.intro, ...list], button: notice.button, url, footnote }),
    });
    if (result.sent) anySent = true;
    else if (/not connected/.test(result.reason)) return false;
    else console.error("[notifications] email not sent", result.reason);
  }
  return anySent;
}
