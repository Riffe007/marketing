import { hubOrigin } from "@/lib/origin";
import { createAdminClient } from "@/lib/supabase/admin";

/** Turns the database scheduler on at this hub's address if it has never been set up. */
export async function ensureScheduler() {
  try {
    const db = createAdminClient();
    if (!db) return;
    const { data, error } = await db.rpc("scheduler_setup", { address: hubOrigin() });
    if (error) console.error("[scheduler] could not set up the scheduler", error.message);
    else if (data) console.info(`[scheduler] turned on at ${hubOrigin()}`);
  } catch (error) {
    console.error("[scheduler] could not set up the scheduler", error);
  }
}
