import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getIntegration } from "@/lib/integrations";
import { socialAccount } from "@/lib/social";

const DAY = 24 * 60 * 60 * 1000;
const WARN_DAYS = 14;
/** Mailchimp's keys end a year after they are made. */
const MAILCHIMP_KEY_DAYS = 365;

export type Reminder = { id: string; text: string };

/** What to say about something that ends at `ends`; null while it is more than two weeks away. */
export function reminderFor(what: string, fix: string, ends: number, now: number): string | null {
  const days = Math.ceil((ends - now) / DAY);
  if (days > WARN_DAYS) return null;
  if (days <= 0) return `${what} has ended. ${fix}`;
  return `${what} ends ${days === 1 ? "tomorrow" : `in ${days} days`}. ${fix}`;
}

/** Sign-ins and keys that have ended or soon will, each with what to do. Needs the server's client. */
export async function loadReminders(client: SupabaseClient, now: number): Promise<Reminder[]> {
  const { data } = await client.from("integration_connections").select("id, config").eq("enabled", true).eq("status", "approved");
  const found = await Promise.all(
    (data ?? []).map(async ({ id, config }) => {
      const name = getIntegration(id)?.name ?? id;
      let text: string | null = null;
      if (id === "mailchimp") {
        const saved = Date.parse((config as { key_saved_at?: string } | null)?.key_saved_at ?? "");
        if (saved) text = reminderFor("The Mailchimp key", "Create a new key in Mailchimp and paste it over the old one.", saved + MAILCHIMP_KEY_DAYS * DAY, now);
      } else if (id === "linkedin") {
        const ends = (await socialAccount(id))?.expiresAt;
        if (ends) text = reminderFor(`The ${name} sign-in`, "Press Sign in again on its card.", ends, now);
      }
      return text ? { id: id as string, text } : null;
    }),
  );
  return found.filter((r) => r !== null);
}
