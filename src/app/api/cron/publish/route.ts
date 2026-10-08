import { NextResponse } from "next/server";
import { publishDue } from "@/lib/publisher";
import { createAdminClient } from "@/lib/supabase/admin";

export const maxDuration = 300;

/** Called on a schedule (Vercel Cron sends "Authorization: Bearer $CRON_SECRET"). */
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "Not allowed" }, { status: 401 });
  }
  const client = createAdminClient();
  if (!client) return NextResponse.json({ error: "Server is not configured" }, { status: 500 });
  return NextResponse.json(await publishDue(client));
}
