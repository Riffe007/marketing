import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * Hub-wide settings that admins change on the Settings screen. They live in the database
 * (app_settings), so they survive redeploys and nobody edits the hosting provider's
 * environment. An empty setting falls back to the environment variable of the old name,
 * then to the built-in default.
 */
export type HubSettings = {
  hubUrl: string | null;
  allowedEmailDomains: string[];
  aiDailyRequestLimit: number;
  aiDailyMediaLimit: number;
  /** Whether people may add their own AI keys for their own use. */
  personalAiKeys: boolean;
};

type Row = {
  hub_url: string | null;
  allowed_email_domains: string[] | null;
  ai_daily_request_limit: number | null;
  ai_daily_media_limit: number | null;
  personal_ai_keys?: boolean | null;
};

const envNumber = (value: string | undefined, fallback: number) => {
  const n = Number(value ?? fallback);
  return Number.isFinite(n) ? n : fallback;
};

export function resolveSettings(row: Row | null, env: Record<string, string | undefined> = process.env): HubSettings {
  const envDomains = (env.ALLOWED_EMAIL_DOMAINS ?? "")
    .split(",")
    .map((d) => d.trim().toLowerCase())
    .filter(Boolean);
  return {
    hubUrl: row?.hub_url ?? null,
    allowedEmailDomains: row?.allowed_email_domains?.length ? row.allowed_email_domains : envDomains,
    aiDailyRequestLimit: row?.ai_daily_request_limit ?? envNumber(env.AI_DAILY_REQUEST_LIMIT, 300),
    aiDailyMediaLimit: row?.ai_daily_media_limit ?? envNumber(env.AI_DAILY_MEDIA_LIMIT, 40),
    personalAiKeys: row?.personal_ai_keys ?? false,
  };
}

/** Reads the settings with the server's own access, so it also works before anyone signs in. */
export async function getSettings(): Promise<HubSettings> {
  const db = createAdminClient();
  if (!db) return resolveSettings(null);
  const { data, error } = await db
    .from("app_settings")
    .select("hub_url, allowed_email_domains, ai_daily_request_limit, ai_daily_media_limit, personal_ai_keys")
    .maybeSingle();
  if (error) console.error("[settings] could not read the hub settings", error.message);
  return resolveSettings((data as Row | null) ?? null);
}

/** "savivets.org, Example.com " → ["savivets.org", "example.com"]; null when one is not a domain. */
export function parseDomains(input: string): string[] | null {
  const domains = [...new Set(input.split(/[\s,;]+/).map((d) => d.trim().toLowerCase().replace(/^@/, "")).filter(Boolean))];
  if (domains.some((d) => !/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(d))) return null;
  return domains;
}
