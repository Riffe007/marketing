import type { SupabaseClient } from "@supabase/supabase-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MediaItem } from "@/lib/media";
import { PROVIDER_PRESETS, canMake, suits } from "@/lib/provider-presets";

vi.mock("@/lib/secrets", () => ({ getSecret: async () => "key", savedSecretNames: async () => new Set() }));
const { finishVideo, makeVideo, videoReady } = await import("@/lib/videos");

describe("AI companies", () => {
  it("only recommends models the company can be used for", () => {
    for (const p of PROVIDER_PRESETS) for (const m of p.recommended) {
      expect(canMake(p.id, m.kind)).toBe(true);
      expect(suits(m.modelId, m.kind)).toBe(true);
    }
    expect(canMake("anthropic", "image")).toBe(false);
    expect(canMake("anthropic", "video")).toBe(false);
    expect(canMake("openai", "video")).toBe(false);
  });
  it("leaves models for other jobs out of the writing list", () => {
    expect(["claude-opus-5-6", "gpt-6.1-terra", "text-embedding-3-small", "gpt-image-2", "gemini-omni-1.2-flash"].filter((id) => suits(id, "chat"))).toEqual(["claude-opus-5-6", "gpt-6.1-terra"]);
  });
});

const fetchMock = vi.fn();
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

const scene = { prompt: "A hall", size: "720x1280", seconds: "8", image: null };
const output = (video: object) => ({ status: "completed", steps: [{ type: "thought", content: [{ type: "thought" }] }, { type: "model_output", content: [{ type: "video", ...video }] }] });

describe("making a video with Google", () => {
  it("waits for the file, then downloads it", async () => {
    fetchMock
      .mockResolvedValueOnce(reply(output({ uri: "https://generativelanguage.googleapis.com/v1beta/files/abc-1:download?alt=media" })))
      .mockResolvedValueOnce(reply({ state: "PROCESSING" }))
      .mockResolvedValueOnce(reply({ state: "ACTIVE" }))
      .mockResolvedValueOnce(new Response("film"));
    expect(Buffer.from((await makeVideo("k", "m", scene, 0)) as ArrayBuffer).toString()).toBe("film");
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://generativelanguage.googleapis.com/v1beta/interactions");
    expect(init.headers["x-goog-api-key"]).toBe("k");
    expect(JSON.parse(init.body)).toMatchObject({ model: "m", input: "A hall", response_format: { aspect_ratio: "9:16", duration: "8s" } });
    expect(fetchMock.mock.calls[3][0]).toBe("https://generativelanguage.googleapis.com/v1beta/files/abc-1:download?alt=media");
  });
  it("takes a video sent in the reply, and starts from a picture", async () => {
    fetchMock.mockResolvedValueOnce(reply(output({ data: Buffer.from("film").toString("base64") })));
    const image = { data: "aW1n", mime_type: "image/png" };
    expect(String(await makeVideo("k", "m", { ...scene, image }, 0))).toBe("film");
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).input[0]).toEqual({ type: "image", ...image });
  });

  const item = { id: "i", user_id: "u" } as MediaItem;
  function db(rows: unknown[] = [{ id: "i" }]) {
    const updates: Record<string, unknown>[] = [];
    const removed: string[][] = [];
    const query = { eq: () => query, select: async () => ({ data: rows }) };
    const bucket = { upload: async () => ({ error: null }), remove: async (p: string[]) => void removed.push(p) };
    const client = { from: () => ({ update: (v: Record<string, unknown>) => (updates.push(v), query) }), storage: { from: () => bucket } };
    return { client: client as unknown as SupabaseClient, updates, removed };
  }
  it("says in plain words why there is no video", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const why = async (response: Response) => {
      fetchMock.mockResolvedValueOnce(response);
      const { client, updates } = db();
      await finishVideo(client, item, () => makeVideo("k", "m", scene, 0));
      expect(updates[0].status).toBe("failed");
      return updates[0].error;
    };
    expect(await why(reply({ error: { message: "quota", status: "RESOURCE_EXHAUSTED" } }, 429))).toMatch(/billing/);
    expect(await why(reply({ status: "completed", steps: [] }))).toMatch(/safety rules/);
    expect(await why(reply({ error: { message: "bad key" } }, 401))).toMatch(/did not accept the saved key/);
  });
  it("saves the file, and removes it if the video was deleted meanwhile", async () => {
    const kept = db();
    await finishVideo(kept.client, item, async () => Buffer.from("film"));
    expect(kept.updates).toEqual([{ status: "ready", storage_path: "u/i.mp4" }]);
    const gone = db([]);
    await finishVideo(gone.client, item, async () => Buffer.from("film"));
    expect(gone.removed).toEqual([["u/i.mp4"]]);
  });
  it("shows Video only once Google has a video model", async () => {
    const client = (preset?: string) => {
      const query = { select: () => query, order: () => query, eq: () => query, then: (done: (r: unknown) => unknown) => Promise.resolve({ data: preset ? [{ llm_providers: { preset } }] : [] }).then(done) };
      return { from: () => query } as unknown as SupabaseClient;
    };
    expect(await videoReady(client())).toBe(false);
    expect(await videoReady(client("openai"))).toBe(false);
    expect(await videoReady(client("google"))).toBe(true);
  });
});
