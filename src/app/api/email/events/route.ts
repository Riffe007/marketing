import { NextResponse } from "next/server";
import { TRACKING_SECRET, readEvent, signedByResend } from "@/lib/newsletters/tracking";
import { getSecret } from "@/lib/secrets";
import { createAdminClient } from "@/lib/supabase/admin";

/** Resend's signed reports of what happened to each newsletter email. */
export async function POST(request: Request) {
  const body = await request.text();
  const secret = await getSecret(TRACKING_SECRET);
  if (!secret || !signedByResend(secret, request.headers, body)) return NextResponse.json({ error: "Not allowed" }, { status: 401 });
  const event = readEvent(body);
  if (!event) return NextResponse.json({ ok: true });
  const { error } = await createAdminClient()!.rpc("record_newsletter_event", { recipient: event.recipient, event: event.event, happened: event.at });
  if (error) {
    // Resend tries again later.
    console.error("[email] report not recorded", error.message);
    return NextResponse.json({ error: "Not recorded" }, { status: 500 });
  }
  return NextResponse.json({ ok: true });
}
