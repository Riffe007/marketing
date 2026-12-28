"use server";

import { getSettings } from "@/lib/settings";
import { redirect } from "next/navigation";
import { hubEmailHtml, sendHubEmail } from "@/lib/email";
import { hubOrigin } from "@/lib/origin";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { TEMP_PASSWORD_FLAG, mustChangePassword } from "@/lib/temp-password";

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
  const invite = String(formData.get("invite") ?? "");
  const fullName = String(formData.get("full_name") ?? "").trim().slice(0, 100);
  // Keeps the private link on the page if something needs correcting.
  const again = `signup&invite=${encodeURIComponent(invite)}&email=${encodeURIComponent(email)}`;

  const allowed = (await getSettings()).allowedEmailDomains;
  if (allowed.length && !allowed.includes(email.split("@")[1] ?? "")) {
    fail("Sign-up is limited to SAVI email addresses.", again);
  }
  if (password.length < 8) fail("Use a password of at least 8 characters.", again);

  // The hub's own address, never the request's Origin header, so the link cannot be pointed elsewhere.
  const origin = hubOrigin();
  const supabase = await createClient();
  const { data, error } = await supabase.auth.signUp({
    email,
    password,
    // The database checks the token against the invitation before creating the account.
    options: { emailRedirectTo: `${origin}/auth/confirm`, data: { invite_token: invite, full_name: fullName } },
  });
  if (error) {
    // The database refuses sign-up without an invitation and its private link. Supabase reports
    // the trigger's refusal as a generic database error, so the invitation is checked by name here.
    fail(
      /database error|not_invited|invalid_invite/i.test(error.message)
        ? "This sign-up link is not valid for this email, or it has expired. Use the newest link in your invitation email, or ask a SAVI admin to resend it."
        : error.message,
      again,
    );
  }

  // With email confirmation off, Supabase signs the user in immediately.
  if (data.session) redirect("/profile?welcome=1");
  redirect(
    `/login?message=${encodeURIComponent("Check your email for a confirmation link, then sign in.")}`,
  );
}

/**
 * Emails a link to choose a new password. The hub sends it itself, through the
 * connected email account, so it does not depend on Supabase's limited mail.
 * The reply is the same whether or not the address has an account.
 */
export async function requestPasswordReset(formData: FormData) {
  const email = String(formData.get("email") ?? "").trim().toLowerCase();
  const done = () =>
    redirect(`/login?message=${encodeURIComponent("If that email has an account, a link to choose a new password is on its way.")}`);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fail("Enter your email address.", "reset");

  const admin = createAdminClient();
  if (!admin) fail("Password reset is not available right now. Ask a SAVI admin.", "reset");
  const { data, error } = await admin!.auth.admin.generateLink({ type: "recovery", email });
  // No account, or a deactivated one: say the same thing, so addresses cannot be tested.
  if (error || !data.properties?.hashed_token) return done();

  const url = `${hubOrigin()}/auth/confirm?token_hash=${data.properties.hashed_token}&type=recovery`;
  const paragraphs = ["Someone asked to reset the password for your SAVI Marketing Hub account.", "Use the button below to choose a new one."];
  const footnote = "This link works once and expires in an hour. If you did not ask for it, you can ignore this email.";
  const sent = await sendHubEmail({
    to: email,
    subject: "Choose a new password for the SAVI Marketing Hub",
    text: `${paragraphs.join("\n\n")}\n\nChoose a new password: ${url}\n\n${footnote}`,
    html: hubEmailHtml({ heading: "Choose a new password", paragraphs, button: "Choose a new password", url, footnote }),
  });
  if (!sent.sent) console.error("Password reset email was not sent", sent.reason);
  done();
}

/** Sets a new password for the person signed in through their reset link or a temporary password. */
export async function setNewPassword(formData: FormData) {
  const password = String(formData.get("password") ?? "");
  if (password.length < 8) redirect(`/reset-password?error=${encodeURIComponent("Use a password of at least 8 characters.")}`);
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");
  // Supabase refuses the password they already have, so a temporary one cannot be kept.
  const { error } = await supabase.auth.updateUser({ password });
  if (error) {
    const message = error.code === "same_password" ? "Choose a password different from your current one." : error.message;
    redirect(`/reset-password?error=${encodeURIComponent(message)}`);
  }
  if (mustChangePassword(user)) {
    // Only the server's own key can lift the mark.
    const cleared = await createAdminClient()?.auth.admin.updateUserById(user.id, { app_metadata: { [TEMP_PASSWORD_FLAG]: false } });
    if (!cleared || cleared.error) {
      console.error("Could not lift the temporary password mark", cleared?.error?.message ?? "no server key");
      redirect(
        `/reset-password?error=${encodeURIComponent("Your new password was saved, but the hub could not open your account. Ask an admin to reset your password.")}`,
      );
    }
  }
  redirect("/");
}

export async function signOut() {
  const supabase = await createClient();
  await supabase.auth.signOut();
  redirect("/login");
}
