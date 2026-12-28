"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { SupabaseClient } from "@supabase/supabase-js";
import { requireProfile } from "@/lib/auth";
import { emailInvitation, issueInviteLink } from "@/lib/invitations";
import { ROLES, audit, can, type Role } from "@/lib/policy";
import { hubOrigin } from "@/lib/origin";
import { createAdminClient } from "@/lib/supabase/admin";
import { TEMP_PASSWORD_FLAG, newTemporaryPassword } from "@/lib/temp-password";

const text = (formData: FormData, name: string) => String(formData.get(name) ?? "").trim();
const back = (kind: "error" | "ok", message: string) => redirect(`/users?${kind}=${encodeURIComponent(message)}`);

async function requireManager() {
  const session = await requireProfile();
  if (!can(session.profile, "users.manage")) back("error", "Only admins can manage people.");
  return session;
}

export async function inviteUser(formData: FormData) {
  const { supabase, user, profile } = await requireManager();
  const email = text(formData, "email").toLowerCase();
  const role = text(formData, "role") as Role;
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) back("error", "Enter a valid email address.");
  if (!ROLES.includes(role)) back("error", "Choose a role.");

  const { data: existing } = await supabase.from("profiles").select("id").eq("email", email).maybeSingle();
  if (existing) back("error", `${email} already has an account.`);

  const { error } = await supabase.from("invitations").upsert({ email, role, accepted_at: null });
  if (error) back("error", error.message);

  const result = await sendInvitation(supabase, email, role, profile.full_name || profile.email);
  void audit(supabase, { actorId: user.id, type: "user.invited", detail: { email, role, emailed: result.sent } });
  revalidatePath("/users");
  if (result.sent) return back("ok", `Invitation emailed to ${email}.`);
  back("error", `${email} is invited, but the email was not sent: ${result.reason}. Use "Copy link" to send it yourself.`);
}

/** The password is returned once, to show the admin; it is never stored or logged. */
export type TemporaryPasswordResult = { email?: string; password?: string; address?: string; error?: string };

/** Creates an account with a temporary password, for when an invitation email is not possible. */
export async function createAccount(_previous: TemporaryPasswordResult, formData: FormData): Promise<TemporaryPasswordResult> {
  const { supabase, user, profile } = await requireProfile();
  if (!can(profile, "users.manage")) return { error: "Only admins can manage people." };
  const email = text(formData, "email").toLowerCase();
  const role = text(formData, "role") as Role;
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { error: "Enter a valid email address." };
  if (!ROLES.includes(role)) return { error: "Choose a role." };
  const admin = createAdminClient();
  if (!admin) return { error: "The server's Supabase key is not set, so accounts cannot be created here." };

  const { data: existing } = await supabase.from("profiles").select("id").eq("email", email).maybeSingle();
  if (existing) return { error: `${email} already has an account. Use Reset password beside their name.` };

  // The database creates accounts only from an invitation and its private token, so this makes
  // one and uses it at once. The role comes from the invitation.
  const { error: inviteError } = await supabase.from("invitations").upsert({ email, role, accepted_at: null });
  if (inviteError) return { error: inviteError.message };
  let token: string | null;
  try {
    token = new URL(await issueInviteLink(supabase, email)).searchParams.get("invite");
  } catch (error) {
    return { error: error instanceof Error ? error.message : "The account could not be created." };
  }

  const password = newTemporaryPassword();
  const { error } = await admin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    user_metadata: { invite_token: token, full_name: text(formData, "full_name").slice(0, 100) },
    app_metadata: { [TEMP_PASSWORD_FLAG]: true },
  });
  if (error) return { error: `The account could not be created: ${error.message}` };

  void audit(supabase, { actorId: user.id, type: "user.created", detail: { email, role } });
  revalidatePath("/users");
  return { email, password, address: `${hubOrigin()}/login` };
}

/** Gives someone a new temporary password. Their old one stops working. */
export async function resetToTemporaryPassword(_previous: TemporaryPasswordResult, formData: FormData): Promise<TemporaryPasswordResult> {
  const { supabase, user, profile } = await requireProfile();
  if (!can(profile, "users.manage")) return { error: "Only admins can manage people." };
  const target = text(formData, "id");
  if (target === user.id) return { error: "Use Forgot password on the sign-in page to change your own." };
  const admin = createAdminClient();
  if (!admin) return { error: "The server's Supabase key is not set, so passwords cannot be reset here." };
  const { data: person } = await supabase.from("profiles").select("email, supreme").eq("id", target).maybeSingle();
  if (!person) return { error: "That person no longer has an account." };
  if (person.supreme) return { error: "Nobody else can reset the supreme admin's password." };

  const password = newTemporaryPassword();
  const { error } = await admin.auth.admin.updateUserById(target, { password, app_metadata: { [TEMP_PASSWORD_FLAG]: true } });
  if (error) return { error: `The password could not be reset: ${error.message}` };

  void audit(supabase, { actorId: user.id, type: "user.password.reset", detail: { email: person.email } });
  return { email: person.email, password, address: `${hubOrigin()}/login` };
}

/** A fresh link (replacing the old one), emailed to the person. */
async function sendInvitation(supabase: SupabaseClient, email: string, role: Role, invitedBy: string) {
  try {
    const link = await issueInviteLink(supabase, email);
    return await emailInvitation({ email, role, link, invitedBy });
  } catch (error) {
    return { sent: false as const, reason: error instanceof Error ? error.message : "the link could not be made" };
  }
}

export async function resendInvite(formData: FormData) {
  const { supabase, user, profile } = await requireManager();
  const email = text(formData, "email");
  const { data: invite } = await supabase.from("invitations").select("role").eq("email", email).is("accepted_at", null).maybeSingle();
  if (!invite) back("error", `There is no open invitation for ${email}.`);
  const result = await sendInvitation(supabase, email, invite!.role as Role, profile.full_name || profile.email);
  void audit(supabase, { actorId: user.id, type: "user.invite.resent", detail: { email, emailed: result.sent } });
  revalidatePath("/users");
  if (result.sent) return back("ok", `Invitation emailed to ${email} again. Earlier links no longer work.`);
  back("error", `The email was not sent: ${result.reason}. Use "Copy link" to send it yourself.`);
}

/** A fresh link for the admin to send themselves. Earlier links stop working. */
export async function copyInviteLink(email: string): Promise<{ link?: string; error?: string }> {
  const session = await requireProfile();
  if (!can(session.profile, "users.manage")) return { error: "Only admins can manage people." };
  try {
    const link = await issueInviteLink(session.supabase, email);
    void audit(session.supabase, { actorId: session.user.id, type: "user.invite.link", detail: { email } });
    revalidatePath("/users");
    return { link };
  } catch (error) {
    return { error: error instanceof Error ? error.message : "Could not make a link." };
  }
}

export async function revokeInvite(formData: FormData) {
  const { supabase, user } = await requireManager();
  const email = text(formData, "email");
  await supabase.from("invitations").delete().eq("email", email).is("accepted_at", null);
  void audit(supabase, { actorId: user.id, type: "user.invite.revoked", detail: { email } });
  revalidatePath("/users");
  back("ok", `The invitation for ${email} was withdrawn.`);
}

/** Changes someone's role, or switches their account off or on. */
export async function updateUser(formData: FormData) {
  const { supabase, user } = await requireManager();
  const target = text(formData, "id");
  const role = text(formData, "role") as Role;
  const active = text(formData, "active") === "true";

  const { data: person } = await supabase.from("profiles").select("email, role, active").eq("id", target).maybeSingle();
  if (!person) return back("error", "That person no longer has an account.");

  // The database applies the change and refuses to leave the hub without an active admin.
  const { error } = await supabase.rpc("admin_update_user", { target, new_role: role, new_active: active });
  if (error) return back("error", error.message);

  // Also block or restore sign-in itself. The database rule above already
  // cuts off a deactivated person's access; this stops new sessions too.
  if (person.active !== active) {
    const admin = createAdminClient();
    if (admin) await admin.auth.admin.updateUserById(target, { ban_duration: active ? "none" : "876000h" });
  }

  void audit(supabase, {
    actorId: user.id,
    type: person.active !== active ? (active ? "user.reactivated" : "user.deactivated") : "user.role.changed",
    detail: { email: person.email, from: person.role, to: role },
  });
  revalidatePath("/", "layout");
  back(
    "ok",
    person.active !== active
      ? `${person.email} has been ${active ? "reactivated" : "deactivated"}.`
      : `${person.email} is now ${role === "admin" ? "an admin" : `a${role === "advisor" ? "n advisor" : " manager"}`}.`,
  );
}
