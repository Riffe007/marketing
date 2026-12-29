import "server-only";
import { createHash } from "node:crypto";
import { getJsonSecret } from "@/lib/secrets";
import { createAdminClient } from "@/lib/supabase/admin";
import { renewAccount } from "@/lib/social/renew";
import { socialAccount } from "@/lib/social/store";
import { PostError, type SocialAccount } from "@/lib/social/types";

// SAVI's Google account: sends email with Gmail, saves pieces as Google Docs, and reads the Docs an
// admin adds to Knowledge. It never reads mail; the permission asked for only allows sending.
const SCOPES = [
  "openid", "email",
  "https://www.googleapis.com/auth/gmail.send",
  "https://www.googleapis.com/auth/drive.file",
  "https://www.googleapis.com/auth/drive.readonly",
];
const DOC = "application/vnd.google-apps.document";
const SIGN_IN_AGAIN = "The Google sign-in has ended. An admin can sign in again under Integrations.";

type Config = Record<string, string>;

async function send(url: string, init: RequestInit = {}) {
  let res: Response;
  try {
    res = await fetch(url, { ...init, signal: AbortSignal.timeout(30_000) });
  } catch {
    throw new PostError("Google could not be reached. Try again in a minute.");
  }
  return res;
}

async function problem(res: Response): Promise<PostError> {
  const data = (await res.json().catch(() => null)) as { error?: { message?: string } | string; error_description?: string } | null;
  const said = (typeof data?.error === "object" ? data.error.message : data?.error_description) ?? `error ${res.status}`;
  if (/has not been used in project|is disabled/i.test(said)) return new PostError("Turn on the Gmail API and the Google Drive API in Google Cloud, wait a minute, then try again.", true, res.status);
  if (res.status === 403 && /scope|permission/i.test(said)) return new PostError("Google did not give the hub this permission. An admin can sign in again under Integrations and tick every box.", true, res.status);
  return new PostError(`Google: ${said.slice(0, 300)}`, false, res.status);
}

async function token(config: Config, values: Record<string, string>) {
  const res = await send("https://oauth2.googleapis.com/token", {
    method: "POST",
    body: new URLSearchParams({ client_id: config.client_id, client_secret: config.client_secret, ...values }),
  });
  if (!res.ok) {
    const failed = await res.clone().json().catch(() => null);
    if (failed?.error === "invalid_grant" && values.grant_type === "refresh_token") throw new PostError(SIGN_IN_AGAIN, true);
    throw await problem(res);
  }
  const data = (await res.json()) as { access_token?: string; refresh_token?: string; scope?: string };
  if (!data.access_token) throw new PostError("Google did not complete the sign-in.");
  return { access: data.access_token, refresh: data.refresh_token, scope: data.scope ?? "" };
}

export function authorizeUrl(config: Config, redirectUri: string, state: string, verifier: string) {
  return `https://accounts.google.com/o/oauth2/v2/auth?${new URLSearchParams({
    response_type: "code", client_id: config.client_id, redirect_uri: redirectUri, state, scope: SCOPES.join(" "),
    // Without these two, Google gives a sign-in that ends after an hour.
    access_type: "offline", prompt: "consent",
    code_challenge: createHash("sha256").update(verifier).digest("base64url"), code_challenge_method: "S256",
  })}`;
}

export async function finishSignIn(config: Config, code: string, redirectUri: string, verifier: string): Promise<SocialAccount> {
  const got = await token(config, { grant_type: "authorization_code", code, redirect_uri: redirectUri, code_verifier: verifier });
  if (!got.refresh) throw new PostError("Google did not let the hub stay signed in. Sign in again.");
  if (SCOPES.slice(2).some((scope) => !got.scope.split(" ").includes(scope))) {
    throw new PostError("Google was not given every permission. Sign in again and tick every box.");
  }
  const email = await address(got.access);
  return { token: got.access, refreshToken: got.refresh, accountId: email, accountName: email };
}

async function address(access: string) {
  const res = await send("https://openidconnect.googleapis.com/v1/userinfo", { headers: { Authorization: `Bearer ${access}` } });
  if (!res.ok) throw await problem(res);
  return String(((await res.json()) as { email?: string }).email ?? "");
}

export async function check() {
  await request("https://www.googleapis.com/drive/v3/about?fields=user");
  return (await socialAccount("google"))?.accountName ?? "Google";
}

/** Whether Gmail and Docs can be used right now. */
export const googleAccount = () => socialAccount("google");

/** One call as SAVI's Google account, renewing its hour-long pass when it has run out. */
async function request(url: string, init: RequestInit = {}): Promise<Response> {
  const account = await googleAccount();
  if (!account) throw new PostError("Google is not connected. An admin can connect it under Integrations.", true);
  const as = (access: string) => send(url, { ...init, headers: { ...init.headers, Authorization: `Bearer ${access}` } });
  let res = await as(account.token);
  if (res.status === 401) {
    const { data } = (await createAdminClient()?.from("integration_connections").select("config").eq("id", "google").maybeSingle()) ?? { data: null };
    const config = { ...(data?.config as Config | undefined), ...(await getJsonSecret("integration:google")) };
    const renewed = await renewAccount("google", account.token, SIGN_IN_AGAIN, (a) => token(config, { grant_type: "refresh_token", refresh_token: a.refreshToken }));
    res = await as(renewed.token);
  }
  if (!res.ok) throw await problem(res);
  return res;
}

// Gmail ------------------------------------------------------------------------------

const line = (value: string) => value.replace(/[\r\n]+/g, " ").trim();
const header = (value: string) => (/^[\x20-\x7e]*$/.test(value) ? value : `=?UTF-8?B?${Buffer.from(value).toString("base64")}?=`);
const base64Lines = (value: string) => Buffer.from(value).toString("base64").replace(/(.{76})/g, "$1\r\n");

/** An email in the form Gmail takes. Line breaks in an address or subject cannot add headers. */
export function mimeMessage(email: { from: string; to: string[]; subject: string; text: string; html?: string }) {
  const boundary = "savi-hub-part";
  const part = (type: string, body: string) => `Content-Type: ${type}; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n${base64Lines(body)}\r\n`;
  const head = `From: ${line(email.from)}\r\nTo: ${email.to.map(line).join(", ")}\r\nSubject: ${header(line(email.subject))}\r\nMIME-Version: 1.0\r\n`;
  if (!email.html) return head + part("text/plain", email.text);
  return `${head}Content-Type: multipart/alternative; boundary="${boundary}"\r\n\r\n--${boundary}\r\n${part("text/plain", email.text)}--${boundary}\r\n${part("text/html", email.html)}--${boundary}--\r\n`;
}

export async function sendWithGmail(email: { to: string[]; subject: string; text: string; html?: string }) {
  const account = await googleAccount();
  const raw = Buffer.from(mimeMessage({ ...email, from: `SAVI <${account?.accountName ?? ""}>` })).toString("base64url");
  await request("https://gmail.googleapis.com/gmail/v1/users/me/messages/send", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ raw }),
  });
}

// Google Docs --------------------------------------------------------------------------

/** The ID in a Google Doc's address; null for anything else. */
export const docId = (link: string) => link.match(/^https:\/\/docs\.google\.com\/document\/(?:u\/\d+\/)?d\/([\w-]{20,})/)?.[1] ?? null;

export async function readDoc(link: string): Promise<{ title: string; text: string }> {
  const id = docId(link);
  if (!id) throw new PostError("that is not the address of a Google Doc");
  try {
    const { name, mimeType } = (await (await request(`https://www.googleapis.com/drive/v3/files/${id}?fields=name,mimeType&supportsAllDrives=true`)).json()) as { name: string; mimeType: string };
    if (mimeType !== DOC) throw new PostError("open it in Google Docs and use File, then Save as Google Docs, first");
    const text = await (await request(`https://www.googleapis.com/drive/v3/files/${id}/export?mimeType=text/plain`)).text();
    return { title: name, text: text.replace(/^\uFEFF/, "").trim() };
  } catch (error) {
    if (error instanceof PostError && error.status === 404) throw new PostError(`share it with ${(await googleAccount())?.accountName} first`);
    throw error;
  }
}

const escape = (value: string) => value.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]!);

/** A piece's text as simple HTML, which Google turns into a Doc. */
export function docHtml(title: string, body: string) {
  const bold = (value: string) => escape(value).replace(/\*\*(.+?)\*\*/g, "<b>$1</b>");
  const blocks = body.trim().split(/\n{2,}/).map((block) => {
    const heading = block.match(/^(#{1,3}) (.+)$/);
    return heading ? `<h${heading[1].length + 1}>${bold(heading[2])}</h${heading[1].length + 1}>` : `<p>${bold(block).replace(/\n/g, "<br>")}</p>`;
  });
  return `<html><body><h1>${escape(title)}</h1>${blocks.join("")}</body></html>`;
}

/** Saves a new Google Doc in SAVI's Drive and lets `editor` edit it. */
export async function createDoc(title: string, body: string, editor: string): Promise<{ url: string; shared: boolean }> {
  const boundary = "savi-hub-part";
  const res = await request("https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id", {
    method: "POST",
    headers: { "Content-Type": `multipart/related; boundary=${boundary}` },
    body: `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify({ name: title.slice(0, 200), mimeType: DOC })}\r\n--${boundary}\r\nContent-Type: text/html; charset=UTF-8\r\n\r\n${docHtml(title, body)}\r\n--${boundary}--`,
  });
  const { id } = (await res.json()) as { id: string };
  const url = `https://docs.google.com/document/d/${id}/edit`;
  if (editor.toLowerCase() === (await googleAccount())?.accountName.toLowerCase()) return { url, shared: true };
  try {
    await request(`https://www.googleapis.com/drive/v3/files/${id}/permissions?sendNotificationEmail=false`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ type: "user", role: "writer", emailAddress: editor }),
    });
    return { url, shared: true };
  } catch (error) {
    // An address with no Google account cannot be given access; the Doc is still there.
    console.error("[google] could not share the Doc", error instanceof Error ? error.message : error);
    return { url, shared: false };
  }
}
