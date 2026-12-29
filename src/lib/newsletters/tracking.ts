import { createHmac, timingSafeEqual } from "node:crypto";

/** Where the signing secret for Resend's delivery reports is kept. */
export const TRACKING_SECRET = "resend-webhook";

/** Resend's report names, and what the hub records for each. */
export const EVENTS: Record<string, string> = {
  "email.delivered": "delivered",
  "email.opened": "opened",
  "email.clicked": "clicked",
  "email.bounced": "bounced",
  "email.suppressed": "bounced",
  "email.complained": "complained",
};

/** Whether a report really came from Resend (it signs them the Svix way) in the last five minutes. */
export function signedByResend(secret: string, headers: Headers, body: string, now = Date.now()) {
  const id = headers.get("svix-id");
  const time = headers.get("svix-timestamp");
  const signatures = headers.get("svix-signature");
  if (!id || !time || !signatures || !(Math.abs(now / 1000 - Number(time)) <= 300)) return false;
  const expected = createHmac("sha256", Buffer.from(secret.replace(/^whsec_/, ""), "base64")).update(`${id}.${time}.${body}`).digest();
  return signatures.split(" ").some((part) => {
    const [version, value] = part.split(",");
    const given = Buffer.from(value ?? "", "base64");
    return version === "v1" && given.length === expected.length && timingSafeEqual(given, expected);
  });
}

/** What to record from a report, or null when it is not about a newsletter or not worth recording. */
export function readEvent(body: string): { recipient: string; event: string; at: string } | null {
  let report: { type?: string; created_at?: string; data?: { tags?: Record<string, string>; bounce?: { type?: string } } };
  try {
    report = JSON.parse(body);
  } catch {
    return null;
  }
  const event = EVENTS[report?.type ?? ""];
  const recipient = report?.data?.tags?.recipient;
  if (!event || !recipient || !/^[0-9a-f-]{36}$/i.test(recipient)) return null;
  // A full mailbox or a busy server is not a dead address.
  if (report.type === "email.bounced" && report.data?.bounce?.type !== "Permanent") return null;
  const at = Date.parse(report.created_at ?? "");
  return { recipient, event, at: new Date(Number.isNaN(at) ? Date.now() : at).toISOString() };
}
