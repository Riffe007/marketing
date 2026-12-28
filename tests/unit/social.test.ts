import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const secrets = vi.hoisted(() => new Map<string, string>());
vi.mock("@/lib/secrets", () => ({
  getSecret: async (n: string) => secrets.get(n) ?? null,
  setSecret: async (n: string, v: string) => void secrets.set(n, v),
  deleteSecret: async (n: string) => void secrets.delete(n),
}));

const linkedin = await import("@/lib/social/linkedin");
const meta = await import("@/lib/social/meta");
const { postDirect, socialRoutes, startState, takeState, toMetrics } = await import("@/lib/social");
const { chooseAccount, publicText } = await import("@/lib/social/types");

const account = { token: "t", accountId: "42", accountName: "SAVI", instagramId: "77", instagramName: "savi" };
const image = { url: async () => "https://x.test/a.png", jpegUrl: async () => "https://x.test/a.jpg", bytes: async () => new ArrayBuffer(3) };
const fetchMock = vi.fn();
const reply = (body: unknown, status = 200, headers = {}) => new Response(JSON.stringify(body), { status, headers });

beforeEach(() => {
  secrets.clear();
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

describe("posting", () => {
  it("posts text and photos to a Facebook Page", async () => {
    fetchMock.mockResolvedValueOnce(reply({ id: "42_1" })).mockResolvedValueOnce(reply({ id: "9", post_id: "42_2" }));
    expect(await meta.postToFacebook(account, { text: "Hi", image: null })).toBe("42_1");
    expect(await meta.postToFacebook(account, { text: "Hi", image })).toBe("42_2");
    expect(fetchMock.mock.calls.map((c) => c[0])).toEqual([expect.stringMatching(/\/42\/feed$/), expect.stringMatching(/\/42\/photos$/)]);
  });

  it("waits for Instagram to prepare the JPEG before publishing", async () => {
    fetchMock
      .mockResolvedValueOnce(reply({ id: "c1" }))
      .mockResolvedValueOnce(reply({ status_code: "IN_PROGRESS" }))
      .mockResolvedValueOnce(reply({ status_code: "FINISHED" }))
      .mockResolvedValueOnce(reply({ id: "m1" }));
    expect(await meta.postToInstagram(account, { text: "Hi", image }, 0)).toBe("m1");
    expect(String(fetchMock.mock.calls[0][1].body)).toContain("a.jpg");
    await expect(meta.postToInstagram(account, { text: "Hi", image: null })).rejects.toMatchObject({ final: true });
  });

  it("uploads the image to LinkedIn, then posts", async () => {
    fetchMock
      .mockResolvedValueOnce(reply({ value: { uploadUrl: "https://www.linkedin.com/dms-uploads/1", image: "urn:li:image:1" } }))
      .mockResolvedValueOnce(new Response(null, { status: 201 }))
      .mockResolvedValueOnce(reply({}, 201, { "x-restli-id": "urn:li:share:5" }));
    expect(await linkedin.postToLinkedIn(account, { text: "Join us (free) #Veterans", image })).toBe("urn:li:share:5");
    const body = JSON.parse(fetchMock.mock.calls[2][1].body);
    expect(body).toMatchObject({ author: "urn:li:organization:42", commentary: "Join us \\(free\\) #Veterans", content: { media: { id: "urn:li:image:1" } } });
  });

  it("does not send the sign-in to an upload address that is not LinkedIn's", async () => {
    fetchMock.mockResolvedValueOnce(reply({ value: { uploadUrl: "https://evil.test/linkedin.com/", image: "u" } }));
    await expect(linkedin.postToLinkedIn(account, { text: "x", image })).rejects.toThrow(/did not accept/);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("never retries a post that may already be out, but does retry a clear refusal", async () => {
    fetchMock.mockRejectedValueOnce(new Error("timeout"));
    await expect(meta.postToFacebook(account, { text: "x", image: null })).rejects.toMatchObject({ final: true });
    fetchMock.mockResolvedValueOnce(reply({}, 502));
    await expect(meta.postToFacebook(account, { text: "x", image: null })).rejects.toMatchObject({ final: true });
    fetchMock.mockResolvedValueOnce(reply({ error: { message: "Rate limit" } }, 400));
    await expect(meta.postToFacebook(account, { text: "x", image: null })).rejects.toMatchObject({ final: false, message: "Facebook: Rate limit" });
  });

  it("stops with the reason when the sign-in has expired", async () => {
    const route = { platform: "linkedin" as const, account: { ...account, expiresAt: Date.now() - 1 } };
    await expect(postDirect({} as never, route, { body: "x", media_id: null })).rejects.toThrow(/expired/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("keeps the writer's image note out of the post", () => {
    expect(publicText("Hello\n\n#Vets\nImage idea: a flag")).toBe("Hello\n\n#Vets");
  });
});

describe("signing in", () => {
  it("accepts a sign-in once, from the admin who started it", async () => {
    const { state } = await startState("meta", "u1");
    expect(await takeState("meta", state, "u2")).toBeNull();
    const again = await startState("meta", "u1");
    expect(await takeState("meta", again.state, "u1")).toBe(again.verifier);
    expect(await takeState("meta", again.state, "u1")).toBeNull();
  });

  it("asks which page to use when there are several", () => {
    const pages = [{ id: "1", name: "SAVI" }, { id: "2", name: "Other" }];
    expect(() => chooseAccount(pages, undefined, "Page")).toThrow(/SAVI \(1\), Other \(2\)/);
    expect(chooseAccount(pages, "savi", "Page").id).toBe("1");
    expect(() => chooseAccount([], undefined, "Page")).toThrow(/does not manage/);
  });

  it("posts directly only to what is connected and signed in", async () => {
    secrets.set("social:meta", JSON.stringify(account));
    expect([...(await socialRoutes(["meta", "linkedin"])).keys()]).toEqual(["facebook", "instagram"]);
    expect((await socialRoutes([])).size).toBe(0);
  });
});

describe("results", () => {
  it("reads each platform's numbers", async () => {
    fetchMock.mockImplementation(async (url: string) =>
      url.includes("/insights?metric=post_media_view")
        ? reply({ data: [{ name: "post_media_view", values: [{ value: 100 }] }, { name: "post_clicks", values: [{ value: 7 }] }] })
        : url.includes("fields=shares")
          ? reply({ shares: { count: 1 }, reactions: { summary: { total_count: 5 } }, comments: { summary: { total_count: 2 } } })
          : url.includes("metric=views")
            ? reply({ data: [{ name: "views", values: [{ value: 50 }] }, { name: "total_interactions", values: [{ value: 4 }] }] })
            : reply({ elements: [{ totalShareStatistics: { impressionCount: 30, clickCount: 3, likeCount: -1, commentCount: 0, shareCount: 0 } }] }),
    );
    expect(await meta.facebookResults(account, "42_1")).toEqual({ impressions: 100, clicks: 7, engagements: 8 });
    expect(toMetrics(await meta.instagramResults(account, "m1"))).toEqual({ impressions: 50, engagements: 4 });
    expect(toMetrics(await linkedin.linkedInResults(account, "urn:li:share:5"))).toEqual({ impressions: 30, clicks: 3, engagements: 0 });
    expect(fetchMock.mock.calls.at(-1)![0]).toContain("shares=List(urn%3Ali%3Ashare%3A5)");
  });
});
