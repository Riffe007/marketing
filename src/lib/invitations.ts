import "server-only";
import { createHash, randomBytes } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { hubEmailHtml, sendHubEmail } from "@/lib/email";
import { hubOrigin } from "@/lib/origin";
import { ROLE_LABELS, type Role } from "@/lib/policy";

/**
 * Gives an open invitation a new private sign-up link, replacing any earlier one.
 * Only a hash of the token is stored; the database checks it at sign-up, and
 * the link stops working after 14 days.
 */
export async function issueInviteLink(supabase: SupabaseClient, email: string): Promise<string> {
  const token = randomBytes(32).toString("base64url");
  const tokenHash = createHash("sha256").update(token, "utf8").digest("hex");
  const { data, error } = await supabase
    .from("invitations")
    .update({ token_hash: tokenHash, sent_at: new Date().toISOString() })
    .eq("email", email)
    .is("accepted_at", null)
    .select("email");
  if (error) throw new Error(error.message);
  if (!data.length) throw new Error(`There is no open invitation for ${email}.`);
  return `${hubOrigin()}/login?mode=signup&invite=${token}&email=${encodeURIComponent(email)}`;
}

/** Emails someone their invitation link. */
export function emailInvitation(input: { email: string; role: Role; link: string; invitedBy: string }) {
  const role = ROLE_LABELS[input.role] ?? input.role;
  const paragraphs = [
    `${input.invitedBy} has invited you to SAVI's Marketing Hub as ${role === "Admin" ? "an" : "a"} ${role}.`,
    "Use the button below to create your account with this email address and choose your password.",
  ];
  const footnote = "This link is just for you and works for 14 days. If you were not expecting it, you can ignore this email.";
  return sendHubEmail({
    to: input.email,
    subject: "You're invited to the SAVI Marketing Hub",
    text: `${paragraphs.join("\n\n")}\n\nCreate your account: ${input.link}\n\n${footnote}`,
    html: hubEmailHtml({ heading: "You're invited", paragraphs, button: "Create your account", url: input.link, footnote }),
  });
}
