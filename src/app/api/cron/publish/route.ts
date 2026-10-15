import { NextResponse } from "next/server";
import { dueOccasions } from "@/lib/automations";
import { fromScheduler } from "@/lib/cron";
import { publishDue } from "@/lib/publisher";
import { createAdminClient } from "@/lib/supabase/admin";

export const maxDuration = 300;

/**
 * The hub's timer, called on a schedule. It first sends out approved content
 * whose time has come, then starts each automation that is due. Every
 * automation runs in its own request (/api/cron/automation), so a slow AI plan
 * can never stop content going out or hold up another automation.
 */
export async function GET(request: Request) {
  if (!fromScheduler(request)) return NextResponse.json({ error: "Not allowed" }, { status: 401 });
  const client = createAdminClient();
  if (!client) return NextResponse.json({ error: "Server is not configured" }, { status: 500 });

  const publishing = await publishDue(client);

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
  return NextResponse.json({
    publishing,
    automations: { due: due.length, started: count("started"), skipped: count("skipped"), failed: count("failed") },
  });
}
