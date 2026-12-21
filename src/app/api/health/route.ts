import { connection } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * Uptime check for monitors. Needs no sign-in, so it says nothing beyond
 * whether the app and its database answer: never error text or settings.
 */
export async function GET() {
  // Always run at request time; a cached answer would hide an outage.
  await connection();

  let db: "ok" | "error" = "error";
  try {
    const client = createAdminClient();
    if (client) {
      const { error } = await client.from("profiles").select("id", { head: true }).limit(1);
      if (!error) db = "ok";
    }
  } catch {
    db = "error";
  }

  const ok = db === "ok";
  return Response.json(
    { ok, db, time: new Date().toISOString() },
    { status: ok ? 200 : 503, headers: { "Cache-Control": "no-store, max-age=0" } },
  );
}
