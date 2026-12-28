import { PostError, call, chooseAccount, type OutgoingPost, type SocialAccount, type SocialResults } from "./types";

// A LinkedIn company page, through LinkedIn's Community Management API.
const REST = "https://api.linkedin.com/rest";
/** LinkedIn retires each version after about a year. An admin can enter a newer one on the card, without code. */
export const DEFAULT_VERSION = "202611";
const SCOPES = ["w_organization_social", "r_organization_social", "rw_organization_admin"];

const headers = (token: string, version = DEFAULT_VERSION) => ({
  Authorization: `Bearer ${token}`,
  "LinkedIn-Version": version,
  "X-Restli-Protocol-Version": "2.0.0",
  "Content-Type": "application/json",
});
const get = (path: string, token: string, version?: string) => call("LinkedIn", `${REST}/${path}`, { headers: headers(token, version) }).then((r) => r.data);
const organization = (id: string) => `urn:li:organization:${id}`;

export function authorizeUrl(config: Record<string, string>, redirectUri: string, state: string) {
  return `https://www.linkedin.com/oauth/v2/authorization?${new URLSearchParams({
    response_type: "code", client_id: config.client_id, redirect_uri: redirectUri, state, scope: SCOPES.join(" "),
  })}`;
}

export async function finishSignIn(config: Record<string, string>, code: string, redirectUri: string): Promise<SocialAccount> {
  const { data } = await call("LinkedIn", "https://www.linkedin.com/oauth/v2/accessToken", {
    method: "POST",
    body: new URLSearchParams({
      grant_type: "authorization_code", code, redirect_uri: redirectUri, client_id: config.client_id, client_secret: config.client_secret,
    }),
  });
  const token = String(data.access_token ?? "");
  const version = config.api_version || undefined;
  const acls = (await get("organizationAcls?q=roleAssignee&role=ADMINISTRATOR&state=APPROVED&count=50", token, version)) as {
    elements?: { organization?: string; organizationTarget?: string }[];
  };
  const ids = [...new Set((acls.elements ?? []).map((e) => (e.organization ?? e.organizationTarget ?? "").split(":").pop()!).filter((id) => /^\d+$/.test(id)))];
  const found = await Promise.all(
    ids.map(async (id) => ({ id, name: await get(`organizations/${id}`, token, version).then((o) => String(o.localizedName ?? id), () => id) })),
  );
  const page = chooseAccount(found, config.account, "LinkedIn company page");
  return { token, accountId: page.id, accountName: page.name, apiVersion: version, expiresAt: Date.now() + Number(data.expires_in ?? 0) * 1000 };
}

export async function check(account: SocialAccount) {
  const org = await get(`organizations/${account.accountId}`, account.token, account.apiVersion);
  return `LinkedIn page "${org.localizedName ?? account.accountName}"`;
}

/** LinkedIn reads these characters as formatting. A # that starts a hashtag is left alone. */
export const escapeCommentary = (text: string) => text.replace(/[\\|{}@[\]()<>*_~]|#(?![\p{L}\p{N}])/gu, "\\$&");

export async function postToLinkedIn(account: SocialAccount, post: OutgoingPost): Promise<string> {
  let image: string | undefined;
  if (post.image) {
    const { data } = await call("LinkedIn", `${REST}/images?action=initializeUpload`, {
      method: "POST",
      headers: headers(account.token, account.apiVersion),
      body: JSON.stringify({ initializeUploadRequest: { owner: organization(account.accountId) } }),
    });
    const { uploadUrl, image: urn } = (data.value ?? {}) as { uploadUrl?: string; image?: string };
    // The sign-in goes with the upload, so the address must be LinkedIn's own.
    if (!uploadUrl || !urn || !/^https:\/\/([a-z0-9-]+\.)*linkedin\.com\//.test(uploadUrl)) throw new PostError("LinkedIn did not accept the image.");
    await call("LinkedIn", uploadUrl, { method: "PUT", headers: { Authorization: `Bearer ${account.token}` }, body: await post.image.bytes() });
    image = urn;
  }
  const reply = await call(
    "LinkedIn",
    `${REST}/posts`,
    {
      method: "POST",
      headers: headers(account.token, account.apiVersion),
      body: JSON.stringify({
        author: organization(account.accountId),
        commentary: escapeCommentary(post.text),
        visibility: "PUBLIC",
        distribution: { feedDistribution: "MAIN_FEED", targetEntities: [], thirdPartyDistributionChannels: [] },
        ...(image ? { content: { media: { id: image } } } : {}),
        lifecycleState: "PUBLISHED",
        isReshareDisabledByAuthor: false,
      }),
    },
    true,
  );
  return reply.headers.get("x-restli-id") ?? "";
}

export async function linkedInResults(account: SocialAccount, id: string): Promise<SocialResults> {
  const list = id.includes(":ugcPost:") ? "ugcPosts" : "shares";
  const data = (await get(
    `organizationalEntityShareStatistics?q=organizationalEntity&organizationalEntity=${encodeURIComponent(organization(account.accountId))}&${list}=List(${encodeURIComponent(id)})`,
    account.token,
    account.apiVersion,
  )) as { elements?: { totalShareStatistics?: Record<string, number> }[] };
  // LinkedIn leaves out posts nobody has seen yet.
  const s = data.elements?.[0]?.totalShareStatistics ?? {};
  return {
    impressions: s.impressionCount ?? 0,
    clicks: s.clickCount ?? 0,
    engagements: (s.likeCount ?? 0) + (s.commentCount ?? 0) + (s.shareCount ?? 0),
  };
}
