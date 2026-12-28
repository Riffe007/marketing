import "server-only";
import { NextResponse } from "next/server";
import type { SupabaseClient, User } from "@supabase/supabase-js";
import type { Profile } from "@/lib/auth";
import { aiProblem } from "@/lib/ai/errors";
import { aiAllowance } from "@/lib/policy";
import { createClient } from "@/lib/supabase/server";
import { mustChangePassword } from "@/lib/temp-password";

type Signed = { supabase: SupabaseClient; user: User; profile: Profile; error?: undefined };
type Refused = { error: NextResponse; supabase?: undefined; user?: undefined; profile?: undefined };

/**
 * The start of every API route a signed-in person calls: they must be signed in and their
 * account active. With `ai`, it also applies the daily AI limit for that kind of request.
 * Returns `error` (a ready response) when the answer is no.
 */
export async function requireApiUser(ai?: "text" | "media"): Promise<Signed | Refused> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: NextResponse.json({ error: "Not signed in" }, { status: 401 }) };

  // A deactivated account cannot read its own profile, so a missing one means no access.
  const { data } = await supabase.from("profiles").select("*").eq("id", user.id).maybeSingle();
  const profile = data as Profile | null;
  if (!profile?.active) {
    return { error: NextResponse.json({ error: "This account does not have access." }, { status: 403 }) };
  }

  if (mustChangePassword(user)) return { error: passwordChangeNeeded() };

  if (ai) {
    const overLimit = await aiAllowance({ id: user.id, role: profile.role }, ai);
    if (overLimit) return { error: NextResponse.json({ error: overLimit }, { status: 429 }) };
  }
  return { supabase, user, profile };
}

/** The answer to someone who is still on a temporary password. */
export const passwordChangeNeeded = () =>
  NextResponse.json({ error: "Choose your own password before using the hub." }, { status: 403 });

/**
 * What to tell the person when something fails. Messages written for people (setup steps an
 * admin can take, limits, things to change in the request) are passed on; anything else, such
 * as a provider's or the database's own error text, is replaced with `fallback`.
 */
export function userMessage(error: unknown, fallback: string) {
  if (error instanceof UserFacingError) return error.message;
  const refused = aiProblem(error);
  if (refused) return refused;
  const message = error instanceof Error ? error.message : "";
  return /\b(admin|Models|Integrations|limit|too large|not found|Describe|Choose)\b/.test(message) ? message : fallback;
}

/** An error whose message is meant for the person who made the request. */
export class UserFacingError extends Error {}
