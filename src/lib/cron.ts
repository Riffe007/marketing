import "server-only";
import { timingSafeEqual } from "node:crypto";

/** Whether a request carries the scheduler's secret (Vercel Cron sends "Authorization: Bearer $CRON_SECRET"). */
export function fromScheduler(request: Request) {
  const secret = process.env.CRON_SECRET;
  const given = request.headers.get("authorization") ?? "";
  const expected = `Bearer ${secret}`;
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return !!secret && a.length === b.length && timingSafeEqual(a, b);
}
