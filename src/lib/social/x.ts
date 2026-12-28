import { createHash } from "node:crypto";
import { getJsonSecret } from "@/lib/secrets";
import { renewAccount } from "./renew";
import { PostError, call, type OutgoingPost, type SocialAccount, type SocialResults } from "./types";

// X, through its v2 API. X charges the app's owner for each post and each reading of results.
const API = "https://api.x.com/2";
const SCOPES = ["tweet.read", "tweet.write", "users.read", "media", "offline.access"];
const ENDED = "The X sign-in has ended. An admin can sign in again under Integrations, then reschedule this.";
/** X's limit for a picture. */
const MAX_IMAGE = 5 * 1024 * 1024;

type Config = Record<string, string>;

async function token(config: Config, values: Record<string, string>) {
  const { data } = await call("X", `${API}/oauth2/token`, {
    method: "POST",
    headers: { Authorization: `Basic ${Buffer.from(`${encodeURIComponent(config.client_id)}:${encodeURIComponent(config.client_secret)}`).toString("base64")}` },
    body: new URLSearchParams({ client_id: config.client_id, ...values }),
  });
  if (!data.access_token) throw new PostError("X did not complete the sign-in.");
  return { access: String(data.access_token), refresh: data.refresh_token ? String(data.refresh_token) : undefined };
}

export function authorizeUrl(config: Config, redirectUri: string, state: string, verifier: string) {
  // X wants spaces as %20, not +.
  return `https://x.com/i/oauth2/authorize?${new URLSearchParams({
    response_type: "code", client_id: config.client_id, redirect_uri: redirectUri, state, scope: SCOPES.join(" "),
    code_challenge: createHash("sha256").update(verifier).digest("base64url"), code_challenge_method: "S256",
  }).toString().replace(/\+/g, "%20")}`;
}

export async function finishSignIn(config: Config, code: string, redirectUri: string, verifier: string): Promise<SocialAccount> {
  const got = await token(config, { grant_type: "authorization_code", code, redirect_uri: redirectUri, code_verifier: verifier });
  if (!got.refresh) throw new PostError("X did not allow the hub to stay signed in. Check the app is a Web App, then sign in again.");
  const { data } = await call("X", `${API}/users/me`, { headers: { Authorization: `Bearer ${got.access}` } });
  const me = data.data as { id: string; username: string };
  return { token: got.access, refreshToken: got.refresh, accountId: me.id, accountName: `@${me.username}` };
}

/** One call as the signed-in account. Its token lasts two hours; X refuses an old one before doing anything, so trying again is safe. */
async function request(account: SocialAccount, path: string, init: RequestInit = {}, publishes = false) {
  const go = (access: string) => call("X", `${API}/${path}`, { ...init, headers: { ...init.headers, Authorization: `Bearer ${access}` } }, publishes);
  try {
    return await go(account.token);
  } catch (error) {
    if (!(error instanceof PostError) || error.status !== 401) throw error;
  }
  const config = await getJsonSecret("integration:x");
  const next = await renewAccount("x", account.token, ENDED, (saved) =>
    token(config, { grant_type: "refresh_token", refresh_token: saved.refreshToken }).catch((error) => {
      throw error instanceof PostError && (error.status === 400 || error.status === 401) ? new PostError(ENDED, true) : error;
    }),
  );
  // Later calls for the same piece use the new token too.
  account.token = next.token;
  return go(next.token);
}

export async function check(account: SocialAccount) {
  const { data } = await request(account, "users/me");
  return `X account @${(data.data as { username: string }).username}`;
}

export async function postToX(account: SocialAccount, post: OutgoingPost): Promise<string> {
  let media: string | undefined;
  if (post.image) {
    let bytes = await post.image.bytes();
    if (bytes.byteLength > MAX_IMAGE) {
      const { default: sharp } = await import("sharp");
      bytes = new Uint8Array(await sharp(Buffer.from(bytes)).flatten({ background: "#ffffff" }).jpeg({ quality: 88 }).toBuffer()).buffer;
    }
    const body = new FormData();
    body.append("media_category", "tweet_image");
    body.append("media", new Blob([bytes]), "image");
    const { data } = await request(account, "media/upload", { method: "POST", body });
    media = (data.data as { id?: string } | undefined)?.id;
    if (!media) throw new PostError("X did not accept the image.");
  }
  const { data } = await request(
    account,
    "tweets",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text: post.text, ...(media ? { media: { media_ids: [media] } } : {}) }),
    },
    true,
  );
  return String((data.data as { id: string }).id);
}

export async function xResults(account: SocialAccount, id: string): Promise<SocialResults> {
  const { data } = await request(account, `tweets/${id}?tweet.fields=public_metrics,non_public_metrics`);
  const post = data.data as { public_metrics?: Record<string, number>; non_public_metrics?: Record<string, number> } | undefined;
  if (!post) throw new PostError("X no longer has this post.");
  const p = post.public_metrics ?? {};
  return {
    impressions: p.impression_count,
    clicks: post.non_public_metrics?.url_link_clicks,
    engagements: (p.like_count ?? 0) + (p.reply_count ?? 0) + (p.retweet_count ?? 0) + (p.quote_count ?? 0),
  };
}
