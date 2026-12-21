import "server-only";
import { timingSafeEqual } from "node:crypto";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * Whether a request comes from the hub's scheduler. The database's own scheduler (turned on
 * under Settings) sends a secret it keeps in Vault; a CRON_SECRET environment variable is
 * still accepted for a scheduler outside the database.
 */
export async function fromScheduler(request: Request) {
  const given = request.headers.get("authorization") ?? "";
  if (!given.startsWith("Bearer ")) return false;
  const secret = process.env.CRON_SECRET;
  if (secret) {
    const a = Buffer.from(given);
    const b = Buffer.from(`Bearer ${secret}`);
    if (a.length === b.length && timingSafeEqual(a, b)) return true;
  }
  const db = createAdminClient();
  if (!db) return false;
  const { data, error } = await db.rpc("scheduler_secret_matches", { token: given.slice("Bearer ".length) });
  if (error) console.error("[cron] could not check the scheduler's secret", error.message);
  return data === true;
}
