import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SocialAccount } from "@/lib/social/types";

const saved: { account: SocialAccount | null } = { account: null };
vi.mock("@/lib/secrets", () => ({ getJsonSecret: async () => ({ client_secret: "s" }) }));
vi.mock("@/lib/social/store", () => ({ socialAccount: async () => saved.account, saveSocialAccount: async (_: string, a: SocialAccount) => void (saved.account = a) }));
vi.mock("@/lib/supabase/admin", () => {
  const query = { select: () => query, eq: () => query, delete: () => query, maybeSingle: async () => ({ data: { config: { client_id: "c" } } }), then: (done: (r: unknown) => unknown) => Promise.resolve({}).then(done) };
  return { createAdminClient: () => ({ from: () => query, rpc: async () => ({ data: true, error: null }) }) };
});
const google = await import("@/lib/google");
const { sendHubEmail } = await import("@/lib/email");

const LINK = "https://docs.google.com/document/d/1AbcdefghijklmnopqrstuvwxyZ/edit?tab=t.0";
const fetchMock = vi.fn();
const reply = (body: unknown, status = 200) => new Response(typeof body === "string" ? body : JSON.stringify(body), { status });
beforeEach(() => {
  saved.account = { token: "old", refreshToken: "r", accountId: "m@savi.test", accountName: "m@savi.test" };
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

const all = "openid email https://www.googleapis.com/auth/gmail.send https://www.googleapis.com/auth/drive.file https://www.googleapis.com/auth/drive.readonly";

describe("signing in to Google", () => {
  it("asks to send mail, never to read it, and to stay signed in", () => {
    const url = new URL(google.authorizeUrl({ client_id: "c" }, "https://hub.test/cb", "st", "v"));
    expect(url.searchParams.get("scope")).toBe(all);
    expect(url.searchParams.get("access_type")).toBe("offline");
  });
  it("needs every box ticked", async () => {
    fetchMock.mockResolvedValueOnce(reply({ access_token: "a", refresh_token: "r", scope: "openid email" }));
    await expect(google.finishSignIn({}, "code", "cb", "v")).rejects.toThrow(/tick every box/);
    fetchMock.mockResolvedValueOnce(reply({ access_token: "a", refresh_token: "r", scope: all })).mockResolvedValueOnce(reply({ email: "m@savi.test" }));
    expect(await google.finishSignIn({}, "code", "cb", "v")).toMatchObject({ accountName: "m@savi.test", refreshToken: "r" });
  });
});

describe("Gmail", () => {
  it("cannot be tricked into adding headers, and keeps accents", () => {
    const mime = google.mimeMessage({ from: "a@x.org", to: ["b@x.org\r\nBcc: c@x.org"], subject: "Café\r\nBcc: d@x.org", text: "Hi", html: "<p>Hi</p>" });
    expect(mime).not.toMatch(/^Bcc:/m);
    expect(mime).toContain("Subject: =?UTF-8?B?");
    expect(mime).toContain("multipart/alternative");
  });
  it("sends the hub's own emails when Resend is not connected, renewing the pass first", async () => {
    fetchMock.mockResolvedValueOnce(reply({}, 401)).mockResolvedValueOnce(reply({ access_token: "new" })).mockResolvedValueOnce(reply({ id: "1" }));
    expect(await sendHubEmail({ to: "b@x.org", subject: "Hi", text: "t", html: "<p>t</p>" })).toEqual({ sent: true });
    expect(fetchMock.mock.calls[2][1].headers.Authorization).toBe("Bearer new");
    expect(saved.account).toMatchObject({ token: "new", refreshToken: "r" });
  });
  it("says so when nothing is connected", async () => {
    saved.account = null;
    expect(await sendHubEmail({ to: "b@x.org", subject: "Hi", text: "t", html: "h" })).toMatchObject({ sent: false, reason: expect.stringMatching(/not connected/) });
  });
});

describe("Google Docs", () => {
  it("only accepts the address of a Doc", () => {
    expect(google.docId(LINK)).toBe("1AbcdefghijklmnopqrstuvwxyZ");
    expect(google.docId("https://evil.test/document/d/1AbcdefghijklmnopqrstuvwxyZ")).toBeNull();
    expect(google.docId("https://docs.google.com/spreadsheets/d/1AbcdefghijklmnopqrstuvwxyZ")).toBeNull();
  });
  it("reads a Doc, and says who to share it with when it cannot", async () => {
    fetchMock.mockResolvedValueOnce(reply({ name: "Voice", mimeType: "application/vnd.google-apps.document" })).mockResolvedValueOnce(reply("\uFEFFBe warm."));
    expect(await google.readDoc(LINK)).toEqual({ title: "Voice", text: "Be warm." });
    fetchMock.mockResolvedValueOnce(reply({ error: { message: "File not found" } }, 404));
    await expect(google.readDoc(LINK)).rejects.toThrow("share it with m@savi.test first");
  });
  it("makes a Doc and still gives the link when it cannot be shared", async () => {
    fetchMock.mockResolvedValueOnce(reply({ id: "d1" })).mockResolvedValueOnce(reply({ error: { message: "no account" } }, 400));
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await google.createDoc("T", "**Hi** <b>\n\n# Next", "b@x.org")).toEqual({ url: "https://docs.google.com/document/d/d1/edit", shared: false });
    expect(fetchMock.mock.calls[0][1].body).toContain("<p><b>Hi</b> &lt;b&gt;</p><h2>Next</h2>");
  });
});
