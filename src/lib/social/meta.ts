import { PostError, call, chooseAccount, type OutgoingPost, type SocialAccount, type SocialResults } from "./types";

// Facebook Pages and Instagram, through Meta's Graph API.
const GRAPH = "https://graph.facebook.com/v27.0";
const SCOPES = [
  "pages_show_list", "pages_manage_posts", "pages_read_engagement", "read_insights",
  "instagram_basic", "instagram_content_publish", "instagram_manage_insights",
];

const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });
const form = (values: Record<string, string>) => new URLSearchParams(values);
const get = (path: string, token: string) => call("Meta", `${GRAPH}/${path}`, { headers: bearer(token) }).then((r) => r.data);

export function authorizeUrl(config: Record<string, string>, redirectUri: string, state: string) {
  return `https://www.facebook.com/v27.0/dialog/oauth?${form({
    client_id: config.client_id, redirect_uri: redirectUri, state, response_type: "code", scope: SCOPES.join(","),
  })}`;
}

export async function finishSignIn(config: Record<string, string>, code: string, redirectUri: string): Promise<SocialAccount> {
  const app = { client_id: config.client_id, client_secret: config.client_secret };
  const exchange = async (values: Record<string, string>) => {
    const { data } = await call("Meta", `${GRAPH}/oauth/access_token`, { method: "POST", body: form({ ...app, ...values }) });
    return String(data.access_token ?? "");
  };
  const short = await exchange({ code, redirect_uri: redirectUri });
  // A long-lived sign-in gives Page access that does not run out after a few hours.
  const long = await exchange({ grant_type: "fb_exchange_token", fb_exchange_token: short });
  const { data } = (await get("me/accounts?fields=id,name,access_token,instagram_business_account{id,username}&limit=100", long)) as {
    data?: { id: string; name: string; access_token: string; instagram_business_account?: { id: string; username?: string } }[];
  };
  const page = chooseAccount(data ?? [], config.account, "Facebook Page");
  return {
    token: page.access_token,
    accountId: page.id,
    accountName: page.name,
    instagramId: page.instagram_business_account?.id,
    instagramName: page.instagram_business_account?.username,
  };
}

export async function check(account: SocialAccount) {
  const page = await get(`${account.accountId}?fields=name`, account.token);
  return `Facebook Page "${page.name}"${account.instagramId ? ` and Instagram @${account.instagramName ?? account.instagramId}` : "; no Instagram business account is linked to it"}`;
}

export async function postToFacebook(account: SocialAccount, post: OutgoingPost): Promise<string> {
  const target = post.image ? "photos" : "feed";
  const body = form({ message: post.text, ...(post.image ? { url: await post.image.url() } : {}) });
  const { data } = await call("Facebook", `${GRAPH}/${account.accountId}/${target}`, { method: "POST", headers: bearer(account.token), body }, true);
  return String(data.post_id ?? data.id);
}

export async function postToInstagram(account: SocialAccount, post: OutgoingPost, pause = 3000): Promise<string> {
  if (!account.instagramId) throw new PostError("No Instagram business account is linked to the Facebook Page.", true);
  if (!post.image) throw new PostError("Instagram posts need an image. Add one, then schedule it again.", true);
  const send = (path: string, values: Record<string, string>, publishes = false) =>
    call("Instagram", `${GRAPH}/${account.instagramId}/${path}`, { method: "POST", headers: bearer(account.token), body: form(values) }, publishes);
  const container = String((await send("media", { image_url: await post.image.jpegUrl(), caption: post.text })).data.id);
  for (let i = 0; ; i++) {
    const { status_code } = await get(`${container}?fields=status_code`, account.token);
    if (status_code === "FINISHED") break;
    if (status_code === "ERROR" || status_code === "EXPIRED") throw new PostError("Instagram could not read the image.");
    if (i >= 8) throw new PostError("Instagram is still preparing the image. It will be tried again.");
    await new Promise((resolve) => setTimeout(resolve, pause));
  }
  return String((await send("media_publish", { creation_id: container }, true)).data.id);
}

type Insight = { data?: { name: string; values?: { value?: unknown }[] }[] };
const metric = (insights: Insight, name: string) => {
  const value = insights.data?.find((m) => m.name === name)?.values?.[0]?.value;
  return typeof value === "number" ? value : undefined;
};

export async function facebookResults(account: SocialAccount, id: string): Promise<SocialResults> {
  const [insights, post] = await Promise.all([
    get(`${id}/insights?metric=post_media_view,post_clicks`, account.token) as Promise<Insight>,
    get(`${id}?fields=shares,reactions.summary(total_count).limit(0),comments.summary(total_count).limit(0)`, account.token) as Promise<{
      shares?: { count?: number };
      reactions?: { summary?: { total_count?: number } };
      comments?: { summary?: { total_count?: number } };
    }>,
  ]);
  return {
    impressions: metric(insights, "post_media_view"),
    clicks: metric(insights, "post_clicks"),
    engagements: (post.shares?.count ?? 0) + (post.reactions?.summary?.total_count ?? 0) + (post.comments?.summary?.total_count ?? 0),
  };
}

export async function instagramResults(account: SocialAccount, id: string): Promise<SocialResults> {
  const insights = (await get(`${id}/insights?metric=views,total_interactions`, account.token)) as Insight;
  return { impressions: metric(insights, "views"), engagements: metric(insights, "total_interactions") };
}
