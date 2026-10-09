import { NextResponse } from "next/server";
import { runDueAutomations } from "@/lib/automations";
import { publishDue } from "@/lib/publisher";
import { createAdminClient } from "@/lib/supabase/admin";

export const maxDuration = 300;

/**
 * The hub's timer, called on a schedule (Vercel Cron sends "Authorization:
 * Bearer $CRON_SECRET"). It runs any automations that are due, then sends out
 * approved content whose time has come.
 */
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "Not allowed" }, { status: 401 });
  }
  const client = createAdminClient();
  if (!client) return NextResponse.json({ error: "Server is not configured" }, { status: 500 });
  const automations = await runDueAutomations(client);
  const publishing = await publishDue(client);
  return NextResponse.json({ automations, publishing });
}
