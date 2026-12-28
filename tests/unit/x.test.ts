import { afterEach, beforeEach, expect, it, vi } from "vitest";

const secrets = vi.hoisted(() => new Map<string, string>());
vi.mock("@/lib/secrets", () => ({
  getSecret: async (n: string) => secrets.get(n) ?? null,
  setSecret: async (n: string, v: string) => void secrets.set(n, v),
  getJsonSecret: async () => ({ client_id: "id", client_secret: "secret" }),
}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({ rpc: async () => ({ data: true, error: null }), from: () => ({ delete: () => ({ eq: async () => ({}) }) }) }),
}));
const x = await import("@/lib/social/x");
const linkedin = await import("@/lib/social/linkedin");
const { linkedinPage } = await import("@/lib/integrations/social");

const fetchMock = vi.fn();
const reply = (body: unknown, status = 200, headers = {}) => new Response(JSON.stringify(body), { status, headers });
const account = () => ({ token: "old", refreshToken: "r1", accountId: "1", accountName: "@savi" });
const image = { url: async () => "", jpegUrl: async () => "", bytes: async () => new ArrayBuffer(3) };
const auth = (i: number) => (fetchMock.mock.calls[i][1].headers as Record<string, string>).Authorization;

beforeEach(() => {
  secrets.clear();
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

it("asks X for what it needs, with PKCE", () => {
  const address = x.authorizeUrl({ client_id: "id" }, "https://hub.test/cb", "s", "v");
  expect(address).toContain("scope=tweet.read%20tweet.write%20users.read%20media%20offline.access");
  expect(new URL(address).searchParams.get("code_challenge_method")).toBe("S256");
});

it("uploads the picture, then posts", async () => {
  fetchMock.mockResolvedValueOnce(reply({ data: { id: "m1" } })).mockResolvedValueOnce(reply({ data: { id: "p1" } }, 201));
  expect(await x.postToX(account(), { text: "Hi", image })).toBe("p1");
  expect(fetchMock.mock.calls[0][1].body.get("media_category")).toBe("tweet_image");
  expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toEqual({ text: "Hi", media: { media_ids: ["m1"] } });
});

it("renews an old sign-in once, saves it, and then posts", async () => {
  secrets.set("social:x", JSON.stringify(account()));
  fetchMock
    .mockResolvedValueOnce(reply({ title: "Unauthorized" }, 401))
    .mockResolvedValueOnce(reply({ access_token: "new", refresh_token: "r2" }))
    .mockResolvedValueOnce(reply({ data: { id: "p1" } }, 201));
  expect(await x.postToX(account(), { text: "Hi", image: null })).toBe("p1");
  expect(auth(2)).toBe("Bearer new");
  expect(JSON.parse(secrets.get("social:x")!)).toMatchObject({ token: "new", refreshToken: "r2" });
});

it("asks for a new sign-in when X has ended it, and passes on X's reason otherwise", async () => {
  secrets.set("social:x", JSON.stringify(account()));
  fetchMock.mockResolvedValueOnce(reply({}, 401)).mockResolvedValueOnce(reply({ error: "invalid_request" }, 400));
  await expect(x.postToX(account(), { text: "Hi", image: null })).rejects.toMatchObject({ final: true, message: expect.stringMatching(/sign in again/) });
  fetchMock.mockResolvedValueOnce(reply({ title: "Forbidden", detail: "Duplicate content" }, 403));
  await expect(x.postToX(account(), { text: "Hi", image: null })).rejects.toMatchObject({ final: false, message: "X: Duplicate content" });
  fetchMock.mockRejectedValueOnce(new Error("timeout"));
  await expect(x.postToX(account(), { text: "Hi", image: null })).rejects.toMatchObject({ final: true });
});

it("reads a post's results", async () => {
  fetchMock.mockResolvedValueOnce(
    reply({ data: { public_metrics: { impression_count: 90, like_count: 3, reply_count: 1, retweet_count: 2, quote_count: 0 }, non_public_metrics: { url_link_clicks: 5 } } }),
  );
  expect(await x.xResults(account(), "p1")).toEqual({ impressions: 90, clicks: 5, engagements: 6 });
});

it("lets an admin move LinkedIn to a newer version without code", async () => {
  fetchMock.mockResolvedValueOnce(reply({}, 201, { "x-restli-id": "urn:li:share:1" }));
  await linkedin.postToLinkedIn({ ...account(), apiVersion: "202711" }, { text: "Hi", image: null });
  expect(fetchMock.mock.calls[0][1].headers["LinkedIn-Version"]).toBe("202711");
  expect(linkedinPage.validate!({ api_version: "2027-11" })).toMatch(/year and month/);
  expect(linkedinPage.validate!({})).toBeNull();
});
