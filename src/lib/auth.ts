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
};

export const requireProfile = cache(async () => {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const { data } = await supabase.from("profiles").select("*").eq("id", user.id).maybeSingle();
  const profile: Profile = (data as Profile | null) ?? {
    id: user.id,
    email: user.email ?? "",
    full_name: null,
    title: null,
    bio: null,
    signoff: null,
    role: "advisor",
  };

  return { supabase, user, profile };
});
