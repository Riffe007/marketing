import { NextResponse } from "next/server";
import { dueOccasions } from "@/lib/automations";
import { fromScheduler } from "@/lib/cron";
import { processGraphBacklog } from "@/lib/knowledge/extract";
import { collectNewsletterResults } from "@/lib/newsletters/send";
import { sendNotifications } from "@/lib/notifications";
import { publishDue } from "@/lib/publisher";
import { syncSalesforce } from "@/lib/salesforce";
import { collectResults } from "@/lib/social";
import { finishStuckVideos } from "@/lib/videos";
import { createAdminClient } from "@/lib/supabase/admin";

export const maxDuration = 300;

/**
 * The hub's timer, called on a schedule. It first sends out approved content
 * whose time has come, then starts each automation that is due. Every
 * automation runs in its own request (/api/cron/automation), so a slow AI plan
 * can never stop content going out or hold up another automation.
 */
export async function GET(request: Request) {
  if (!(await fromScheduler(request))) return NextResponse.json({ error: "Not allowed" }, { status: 401 });
  const client = createAdminClient();
  if (!client) return NextResponse.json({ error: "Server is not configured" }, { status: 500 });
  const startedAt = Date.now();

  let publishing;
  try {
    publishing = await publishDue(client);
  } catch (error) {
    console.error("[cron] publishing failed", error);
    publishing = { error: "Publishing failed; see the server log." };
  }

  const due = await dueOccasions(client);
  const started = await Promise.all(
    due.map(async ({ automation, occasion }) => {
      try {
        const res = await fetch(new URL("/api/cron/automation", request.url), {
          method: "POST",
          headers: { authorization: request.headers.get("authorization")!, "content-type": "application/json" },
          body: JSON.stringify({ automationId: automation.id, occasion }),
          signal: AbortSignal.timeout(30_000),
        });
        return res.ok ? (((await res.json()) as { started: boolean }).started ? "started" : "skipped") : "failed";
      } catch (error) {
        console.error(`Could not start automation "${automation.name}"`, error);
        return "failed";
      }
    }),
  );
  const count = (status: string) => started.filter((s) => s === status).length;

  // Videos whose page was closed before they finished, then the emails to approvers.
  const videos = await finishStuckVideos(client).catch((error) => {
    console.error("[cron] video sweep failed", error);
    return 0;
  });
  const results = await collectResults(client).catch((error) => {
    console.error("[cron] collecting results failed", error);
    return null;
  });
  const newsletters = await collectNewsletterResults(client).catch((error) => {
    console.error("[cron] newsletter results failed", error);
    return null;
  });
  const salesforce = await syncSalesforce(client).catch((error) => {
    console.error("[cron] Salesforce sync failed", error);
    return null;
  });
  await sendNotifications(client, "reason" in publishing ? publishing.reason : undefined);

  // Knowledge documents waiting to be read into the knowledge graph, in the time left (a minute
  // spare). A document that does not finish carries on next run; this never holds up sending.
  const graph = await processGraphBacklog(client, {
    maxDocuments: 2,
    deadline: startedAt + (maxDuration - 60) * 1000,
  }).catch((error) => {
    console.error("[cron] knowledge graph run failed", error);
    return null;
  });
  if (graph && (graph.processed || graph.failed || graph.paused || graph.reason)) console.info("[cron] knowledge graph", graph);

  // One row per run, so the command center can show whether sending is healthy.
  const sentOk = "sent" in publishing;
  const { error: logError } = await client.from("scheduler_runs").insert({
    duration_ms: Date.now() - startedAt,
    due: sentOk ? publishing.due : 0,
    sent: sentOk ? publishing.sent : 0,
    failed: sentOk ? publishing.failed : 0,
    gave_up: sentOk ? publishing.gaveUp : 0,
    automations_started: count("started"),
    automations_failed: count("failed"),
    blocked_reason: sentOk ? (publishing.reason ?? null) : "Publishing failed",
    ok: sentOk && !count("failed"),
  });
  if (logError) console.error("[cron] could not record the run", logError.message);

  return NextResponse.json({
    publishing,
    automations: { due: due.length, started: count("started"), skipped: count("skipped"), failed: count("failed") },
    videos,
    results,
    newsletters,
    salesforce,
    graph,
  });
}
