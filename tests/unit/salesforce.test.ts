import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";

const secrets = vi.hoisted(() => new Map<string, string>());
const lock = vi.hoisted(() => ({ held: false }));
vi.mock("@/lib/secrets", () => ({
  getSecret: async (n: string) => secrets.get(n) ?? null,
  setSecret: async (n: string, v: string) => void secrets.set(n, v),
  getJsonSecret: async () => ({}),
}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    rpc: async () => {
      if (lock.held) return { data: false, error: null };
      lock.held = true;
      return { data: true, error: null };
    },
    from: () => ({ delete: () => ({ eq: async () => void (lock.held = false) }) }),
  }),
}));

const sf = await import("@/lib/salesforce");
const config = { instance_url: "https://savi.my.salesforce.com", client_id: "id", client_secret: "secret" };
const account = { token: "old", refreshToken: "r1", instanceUrl: config.instance_url, accountId: "x", accountName: "SAVI" };
const fetchMock = vi.fn();
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

beforeEach(() => {
  secrets.clear();
  lock.held = false;
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

describe("Salesforce", () => {
  it("signs in with PKCE, on Salesforce's own address only", () => {
    const url = new URL(sf.authorizeUrl(config, "https://hub.test/cb", "s", "verifier"));
    expect(url.origin).toBe(config.instance_url);
    expect(url.searchParams.get("code_challenge")).toBe(createHash("sha256").update("verifier").digest("base64url"));
    expect(() => sf.authorizeUrl({ ...config, instance_url: "https://evil.test" }, "x", "s", "v")).toThrow();
  });

  it("uses each refresh token once when two requests expire together", async () => {
    secrets.set("social:salesforce", JSON.stringify(account));
    let refreshes = 0;
    fetchMock.mockImplementation(async (url: string, init: RequestInit) => {
      if (url.endsWith("/token")) {
        refreshes++;
        expect(String(init.body)).toContain("refresh_token=r1");
        return reply({ access_token: "new", refresh_token: "r2" });
      }
      return (init.headers as Record<string, string>).Authorization === "Bearer new" ? reply({ ok: 1 }) : reply([{ message: "expired" }], 401);
    });
    const both = await Promise.all([sf.salesforceRequest(config, "/limits"), sf.salesforceRequest(config, "/limits")]);
    expect(both).toEqual([{ ok: 1 }, { ok: 1 }]);
    expect(refreshes).toBe(1);
    expect(JSON.parse(secrets.get("social:salesforce")!)).toMatchObject({ token: "new", refreshToken: "r2" });
  });

  it("asks for a new sign-in when Salesforce has ended it", async () => {
    secrets.set("social:salesforce", JSON.stringify(account));
    fetchMock.mockResolvedValueOnce(reply([{}], 401)).mockResolvedValueOnce(reply({ error: "invalid_grant" }, 400));
    await expect(sf.salesforceRequest(config, "/limits")).rejects.toThrow(/sign in again/);
  });

  it("works as the app itself when nobody has signed in", async () => {
    fetchMock.mockResolvedValueOnce(reply({ access_token: "app" })).mockResolvedValueOnce(reply({ ok: 1 }));
    expect(await sf.salesforceRequest(config, "/limits")).toEqual({ ok: 1 });
    expect(String(fetchMock.mock.calls[0][1].body)).toContain("client_credentials");
  });

  it("keeps totals, and copes with fields it may not see", () => {
    expect(sf.toCampaignRow({ Id: "701", Name: "Spring", NumberOfLeads: 2, NumberOfContacts: 3, AmountWonOpportunities: 50.5 })).toMatchObject({
      id: "701", people: 5, amount_won: 50.5, responses: 0, cost: null,
    });
  });

  it("gives the AI only linked campaigns, under the hub's name", () => {
    const row = { ...sf.toCampaignRow({ Id: "1", Name: "In memory of a person", NumberOfResponses: 4 }), campaign_id: "c", campaigns: { name: "Spring drive" } };
    const text = sf.salesforceDigest([row, { ...row, campaign_id: null, campaigns: null }]);
    expect(text).toContain("Spring drive: 0 sent, 0 people in the campaign, 4 responses");
    expect(text).not.toContain("memory");
    expect(sf.salesforceDigest([])).toBe("");
  });
});
