import { cache } from "react";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import type { Role } from "@/lib/policy";
import { mustChangePassword } from "@/lib/temp-password";

export type Profile = {
  id: string;
  email: string;
  full_name: string | null;
  title: string | null;
  bio: string | null;
  signoff: string | null;
  role: Role;
  active: boolean;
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

  // Someone on a temporary password can go nowhere else until they choose their own.
  if (mustChangePassword(user)) redirect("/reset-password");

  return { supabase, user, profile };
});
