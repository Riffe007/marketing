/**
 * Runs once when a server starts. In production it makes sure the database's scheduler is
 * set up (only the first time; see scheduler_setup), so a new deployment needs no setup.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs" || process.env.VERCEL_ENV !== "production") return;
  const { ensureScheduler } = await import("@/lib/scheduler-setup");
  // Not awaited: the server should not wait on the database to start answering.
  void ensureScheduler();
}
