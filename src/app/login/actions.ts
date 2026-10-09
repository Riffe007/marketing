"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";

function credentials(formData: FormData) {
  return {
    email: String(formData.get("email") ?? "").trim().toLowerCase(),
    password: String(formData.get("password") ?? ""),
  };
}

const fail = (message: string, mode = "") =>
  redirect(`/login?${mode ? `mode=${mode}&` : ""}error=${encodeURIComponent(message)}`);

export async function signIn(formData: FormData) {
  const { email, password } = credentials(formData);
  const supabase = await createClient();
  const { error } = await supabase.auth.signInWithPassword({ email, password });
  if (error) {
    fail(
      error.code === "invalid_credentials"
        ? "That email and password do not match an account. If you are new, choose Create an account below."
        : error.code === "user_banned"
          ? "This account has been deactivated. Ask an admin if you need access."
          : error.message,
    );
  }
  redirect("/");
}

export async function signUp(formData: FormData) {
  const { email, password } = credentials(formData);

  const allowed = (process.env.ALLOWED_EMAIL_DOMAINS ?? "")
    .split(",")
    .map((d) => d.trim().toLowerCase())
    .filter(Boolean);
  if (allowed.length && !allowed.includes(email.split("@")[1] ?? "")) {
    fail("Sign-up is limited to SAVI email addresses.", "signup");
  }
  if (password.length < 8) fail("Use a password of at least 8 characters.", "signup");

  const origin = (await headers()).get("origin") ?? "";
  const supabase = await createClient();
  const { data, error } = await supabase.auth.signUp({
    email,
    password,
    options: { emailRedirectTo: `${origin}/auth/confirm` },
  });
  if (error) {
    // The database refuses sign-up for anyone without an invitation.
    fail(
      /database error|not_invited/i.test(error.message)
        ? "This email has not been invited. Ask a SAVI admin to invite you, then try again."
        : error.message,
      "signup",
    );
  }

  // With email confirmation off, Supabase signs the user in immediately.
  if (data.session) redirect("/profile?welcome=1");
  redirect(
    `/login?message=${encodeURIComponent("Check your email for a confirmation link, then sign in.")}`,
  );
}

export async function signOut() {
  const supabase = await createClient();
  await supabase.auth.signOut();
  redirect("/login");
}
