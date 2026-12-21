import { beforeEach, describe, expect, it, vi } from "vitest";

const people: Record<string, { role: string; ai_key_mode: string }> = {};

vi.mock("@/lib/secrets", () => ({ getSecret: async () => null, savedSecretNames: async () => new Set() }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: () => ({
      select: () => ({
        eq: (_: string, id: string) => ({ maybeSingle: async () => ({ data: people[id] ?? null }) }),
      }),
    }),
  }),
}));

const { canUseProvider, usableModels, accessSummary } = await import("@/lib/models");
type Provider = Parameters<typeof canUseProvider>[0];

const provider = (over: Partial<Provider> = {}): Provider => ({
  id: "p",
  name: "OpenAI",
  preset: "openai",
  base_url: null,
  key_env: null,
  owner_id: null,
  allowed_roles: [],
  allowed_users: [],
  ...over,
});

const advisor = { id: "a1", role: "advisor" as const, mode: "shared" as const };
const manager = { id: "m1", role: "manager" as const, mode: "shared" as const };
const admin = { id: "ad", role: "admin" as const, mode: "shared" as const };
const onOwnKey = { ...advisor, mode: "individual" as const };

describe("who may use an AI account", () => {
  it("lets everyone use a shared account with no limits, background work included", () => {
    for (const user of [advisor, manager, admin, null]) expect(canUseProvider(provider(), user)).toBe(true);
  });

  it("limits a shared account to its roles and people, and always admins", () => {
    const events = provider({ allowed_roles: ["manager"], allowed_users: ["a2"] });
    expect(canUseProvider(events, manager)).toBe(true);
    expect(canUseProvider(events, { id: "a2", role: "advisor", mode: "shared" })).toBe(true);
    expect(canUseProvider(events, admin)).toBe(true);
    expect(canUseProvider(events, advisor)).toBe(false);
  });

  it("gives someone an admin put on their own key only their own accounts", () => {
    const mine = provider({ owner_id: "a1" });
    expect(canUseProvider(mine, onOwnKey)).toBe(true);
    expect(canUseProvider(provider(), onOwnKey)).toBe(false);
    expect(canUseProvider(provider({ owner_id: "m1" }), onOwnKey)).toBe(false);
  });

  it("never lets anyone else use a personal account, or its owner once back on shared", () => {
    const mine = provider({ owner_id: "a1" });
    expect(canUseProvider(mine, advisor)).toBe(false);
    expect(canUseProvider(mine, { ...manager, mode: "individual" })).toBe(false);
    expect(canUseProvider(mine, admin)).toBe(false);
    expect(canUseProvider(mine, null)).toBe(false);
  });

  it("says who an account is open to", () => {
    const names = new Map([["a2", "Jordan Lee"]]);
    expect(accessSummary(provider(), names)).toBe("Everyone");
    expect(accessSummary(provider({ allowed_roles: ["board"], allowed_users: ["a2", "gone"] }), names)).toBe(
      "Admins and Board members, Jordan Lee, a former member",
    );
  });
});

describe("the models offered to a person", () => {
  const model = (id: string, p: Provider, isDefault = false) => ({
    id,
    kind: "chat",
    label: id,
    model_id: id,
    provider_id: p.id,
    enabled: true,
    is_default: isDefault,
    llm_providers: p,
  });
  const shared = provider({ id: "shared" });
  const events = provider({ id: "events", allowed_roles: ["manager"] });
  const personal = provider({ id: "mine", owner_id: "a1" });
  const rows = [model("mine-1", personal), model("events-1", events), model("shared-1", shared, true)];
  const supabase = {
    from: () => {
      const q = { select: () => q, order: () => q, eq: () => q, then: (r: (v: unknown) => void) => r({ data: rows }) };
      return q;
    },
  } as never;

  beforeEach(() => {
    people.a1 = { role: "advisor", ai_key_mode: "individual" };
    people.m1 = { role: "manager", ai_key_mode: "shared" };
  });

  it("offers someone on their own key only their own models, labelled", async () => {
    const models = await usableModels(supabase, "chat", "a1");
    expect(models.map((m) => m.label)).toEqual(["mine-1 (your key)"]);
  });

  it("offers a limited account only to those it is open to", async () => {
    expect((await usableModels(supabase, "chat", "m1")).map((m) => m.id)).toEqual(["shared-1", "events-1"]);
  });

  it("gives background work the shared accounts only", async () => {
    expect((await usableModels(supabase, "chat", null)).map((m) => m.id)).toEqual(["shared-1", "events-1"]);
  });

  it("puts someone moved back to shared accounts on them, not their old key", async () => {
    people.a1.ai_key_mode = "shared";
    expect((await usableModels(supabase, "chat", "a1")).map((m) => m.id)).toEqual(["shared-1"]);
  });
});
