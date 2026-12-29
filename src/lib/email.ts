import "server-only";
import { googleAccount, sendWithGmail } from "@/lib/google";
import { getJsonSecret } from "@/lib/secrets";
import { createAdminClient } from "@/lib/supabase/admin";

type HubEmail = { to: string; subject: string; text: string; html: string };
type SendResult = { sent: true } | { sent: false; reason: string };

/**
 * Sends one of the hub's own emails (invitations, password resets) through the
 * Resend or Gmail account connected under Integrations. Never throws: the caller decides
 * what to tell the person when it could not be sent.
 */
export async function sendHubEmail(email: HubEmail): Promise<SendResult> {
  const admin = createAdminClient();
  if (!admin) return { sent: false, reason: "the server's Supabase key is not set" };
  const [{ data: connection }, secrets] = await Promise.all([
    admin.from("integration_connections").select("config").eq("id", "resend").maybeSingle(),
    getJsonSecret("integration:resend"),
  ]);
  const from = (connection?.config as Record<string, string> | undefined)?.from;
  if (!connection || !from || !secrets.api_key) {
    if (!(await googleAccount())) return { sent: false, reason: "email is not connected yet (an admin can connect Gmail or Resend under Integrations)" };
    try {
      await sendWithGmail({ ...email, to: [email.to] });
      return { sent: true };
    } catch (error) {
      return { sent: false, reason: error instanceof Error ? error.message : "Gmail could not send it" };
    }
  }
  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${secrets.api_key}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from, to: [email.to], subject: email.subject, text: email.text, html: email.html }),
    });
    if (!res.ok) return { sent: false, reason: `Resend refused it (${res.status}): ${(await res.text()).slice(0, 200)}` };
    return { sent: true };
  } catch (error) {
    return { sent: false, reason: error instanceof Error ? error.message : "Resend could not be reached" };
  }
}

const escape = (value: string) =>
  value.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/** A plain, branded email with one button. Works in every mail app, light or dark. */
export function hubEmailHtml(input: { heading: string; paragraphs: string[]; button: string; url: string; footnote: string }) {
  const url = escape(input.url);
  return `<!doctype html><html><body style="margin:0;padding:24px;background:#f4f6fa;font-family:-apple-system,Segoe UI,Roboto,Arial,sans-serif;color:#1e293b">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#ffffff;border-radius:12px;overflow:hidden">
<tr><td style="background:#04235c;padding:20px 28px;color:#ffffff;font-size:18px;font-weight:600">SAVI Marketing Hub</td></tr>
<tr><td style="padding:28px">
<h1 style="margin:0 0 16px;font-size:20px;color:#04235c">${escape(input.heading)}</h1>
${input.paragraphs.map((p) => `<p style="margin:0 0 14px;font-size:15px;line-height:1.55">${escape(p)}</p>`).join("")}
<p style="margin:24px 0"><a href="${url}" style="display:inline-block;background:#04235c;color:#ffffff;text-decoration:none;padding:12px 22px;border-radius:8px;font-weight:600">${escape(input.button)}</a></p>
<p style="margin:0 0 8px;font-size:13px;color:#64748b">If the button does not work, copy this address into your browser:</p>
<p style="margin:0 0 20px;font-size:13px;word-break:break-all"><a href="${url}" style="color:#0093d0">${url}</a></p>
<p style="margin:0;font-size:13px;color:#64748b">${escape(input.footnote)}</p>
</td></tr></table></td></tr></table></body></html>`;
}
