import { after, NextResponse } from "next/server";
import { claimOccasion, runAutomation, type Automation, type Occasion } from "@/lib/automations";
import { fromScheduler } from "@/lib/cron";
import { createAdminClient } from "@/lib/supabase/admin";

export const maxDuration = 300;

/**
 * Runs one due automation for the timer (/api/cron/publish), in a request of
 * its own so it gets the full time limit. Replies once the occasion is claimed;
 * the AI plans the campaign after the reply has gone.
 */
export async function POST(request: Request) {
  if (!(await fromScheduler(request))) return NextResponse.json({ error: "Not allowed" }, { status: 401 });
  const db = createAdminClient();
  if (!db) return NextResponse.json({ error: "Server is not configured" }, { status: 500 });

  const { automationId, occasion } = (await request.json()) as { automationId: string; occasion: Occasion };
  const { data } = await db.from("automations").select("*").eq("id", automationId).eq("enabled", true).maybeSingle();
  const automation = data as Automation | null;
  if (!automation) return NextResponse.json({ started: false });

  let runId: number | null;
  try {
    runId = await claimOccasion(db, automation.id, occasion.key);
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Could not start" }, { status: 500 });
  }
  if (runId === null) return NextResponse.json({ started: false });
  after(() => runAutomation(db, automation, occasion, runId));
  return NextResponse.json({ started: true }, { status: 202 });
}
