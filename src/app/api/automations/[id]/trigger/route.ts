import { timingSafeEqual } from "node:crypto";
import { after, NextResponse } from "next/server";
import { claimOccasion, occasionFrom, runAutomation, todayIn, type Automation } from "@/lib/automations";
import { getSecret } from "@/lib/secrets";
import { createAdminClient } from "@/lib/supabase/admin";

export const maxDuration = 300;

/**
 * Lets a connected tool start an automation, for example when a new event is
 * added in Salesforce:
 *   POST /api/automations/<id>/trigger   Authorization: Bearer <key>
 *   { "id": "evt-123", "event": "Resume workshop", "place": "Downtown office" }
 * Every text value sent can be used in the campaign template as {event}, {place}
 * and so on. "id" is optional; when given, the same id never creates a second campaign.
 *
 * It replies as soon as the campaign is accepted (202), because tools such as
 * Zapier give up after about 30 seconds; the AI then plans it in the background.
 * Progress and any failure show on the Automations screen.
 */
export async function POST(request: Request, { params }: RouteContext<"/api/automations/[id]/trigger">) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) return NextResponse.json({ error: "Not found" }, { status: 404 });

  const key = await getSecret(`automation:${id}`);
  const given = request.headers.get("authorization")?.replace(/^Bearer /, "") ?? "";
  const a = Buffer.from(given);
  const b = Buffer.from(key ?? "");
  const ok = key !== null && a.length === b.length && timingSafeEqual(a, b);
  if (!ok) return NextResponse.json({ error: "Not allowed" }, { status: 401 });

  const db = createAdminClient()!;
  const { data } = await db.from("automations").select("*").eq("id", id).maybeSingle();
  const automation = data as Automation | null;
  if (!automation || automation.trigger_type !== "webhook") return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (!automation.enabled) return NextResponse.json({ error: "This automation is paused" }, { status: 409 });

  const body = ((await request.json().catch(() => null)) ?? {}) as Record<string, unknown>;
  const vars: Record<string, string> = {};
  for (const [name, value] of Object.entries(body)) {
    if (/^\w+$/.test(name) && (typeof value === "string" || typeof value === "number")) vars[name] = String(value).slice(0, 500);
  }

  // {month}, {year} and {date} as for every other trigger; values the tool sends take precedence.
  const runKey = typeof body.id === "string" || typeof body.id === "number" ? `event:${body.id}` : `call:${Date.now()}`;
  const occasion = occasionFrom(automation, todayIn(), runKey, vars);
  let runId: number | null;
  try {
    runId = await claimOccasion(db, automation.id, occasion.key);
  } catch {
    return NextResponse.json({ error: "Could not start the automation. Try again shortly." }, { status: 500 });
  }
  // A failed run with the same id is tried again (up to a limit); a finished one is not.
  if (runId === null) return NextResponse.json({ created: false, reason: "Already handled" });

  after(() => runAutomation(db, automation, occasion, runId));
  return NextResponse.json({ created: true, status: "drafting" }, { status: 202 });
}
