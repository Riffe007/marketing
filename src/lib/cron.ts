import "server-only";
import { timingSafeEqual } from "node:crypto";

/** Whether a request carries the scheduler's secret (Vercel Cron sends "Authorization: Bearer $CRON_SECRET"). */
export function fromScheduler(request: Request) {
  const secret = process.env.CRON_SECRET;
  const given = request.headers.get("authorization") ?? "";
  const expected = `Bearer ${secret}`;
  return !!secret && given.length === expected.length && timingSafeEqual(Buffer.from(given), Buffer.from(expected));
}
