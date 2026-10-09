"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireProfile } from "@/lib/auth";
import { ROLES, audit, can, type Role } from "@/lib/policy";
import { createAdminClient } from "@/lib/supabase/admin";

const text = (formData: FormData, name: string) => String(formData.get(name) ?? "").trim();
const back = (kind: "error" | "ok", message: string) => redirect(`/users?${kind}=${encodeURIComponent(message)}`);

async function requireManager() {
  const session = await requireProfile();
  if (!can(session.profile, "users.manage")) back("error", "Only admins can manage people.");
  return session;
}

export async function inviteUser(formData: FormData) {
  const { supabase, user } = await requireManager();
  const email = text(formData, "email").toLowerCase();
  const role = text(formData, "role") as Role;
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) back("error", "Enter a valid email address.");
  if (!ROLES.includes(role)) back("error", "Choose a role.");

  const { data: existing } = await supabase.from("profiles").select("id").eq("email", email).maybeSingle();
  if (existing) back("error", `${email} already has an account.`);

  const { error } = await supabase.from("invitations").upsert({ email, role, accepted_at: null });
  if (error) back("error", error.message);

  void audit(supabase, { actorId: user.id, type: "user.invited", detail: { email, role } });
  revalidatePath("/users");
  back("ok", `${email} is invited as ${role}. Send them the sign-up link below.`);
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
