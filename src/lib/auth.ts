import { cache } from "react";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import type { Role } from "@/lib/policy";

export type Profile = {
  id: string;
  email: string;
  full_name: string | null;
  title: string | null;
  bio: string | null;
  signoff: string | null;
  role: Role;
  active: boolean;
  /** "individual": an admin has this person on their own AI key instead of SAVI's shared accounts. */
  ai_key_mode: "shared" | "individual";
};

export const requireProfile = cache(async () => {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  // Every account has a profile, and a deactivated account cannot read its own,
  // so a missing or inactive profile means this person no longer has access.
  const { data } = await supabase.from("profiles").select("*").eq("id", user.id).maybeSingle();
  const profile = data as Profile | null;
  if (!profile || !profile.active) {
    await supabase.auth.signOut();
    redirect(`/login?error=${encodeURIComponent("This account has been deactivated. Ask an admin if you need access.")}`);
  }

  return { supabase, user, profile };
});
