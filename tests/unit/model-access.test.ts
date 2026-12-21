import { beforeEach, describe, expect, it, vi } from "vitest";

const settings = { personalAiKeys: true };
const roles: Record<string, string> = {};

vi.mock("@/lib/settings", () => ({ getSettings: async () => settings }));
vi.mock("@/lib/secrets", () => ({ getSecret: async () => null, savedSecretNames: async () => new Set() }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: () => ({
      select: () => ({
        eq: (_: string, id: string) => ({ maybeSingle: async () => ({ data: roles[id] ? { role: roles[id] } : null }) }),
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

const advisor = { id: "a1", role: "advisor" as const };
const manager = { id: "m1", role: "manager" as const };
const admin = { id: "ad", role: "admin" as const };

describe("who may use an AI account", () => {
  it("lets everyone use a shared account with no limits, background work included", () => {
    for (const user of [advisor, manager, admin, null]) expect(canUseProvider(provider(), user, false)).toBe(true);
  });

  it("limits a shared account to its roles and people, and always admins", () => {
    const events = provider({ allowed_roles: ["manager"], allowed_users: ["a2"] });
    expect(canUseProvider(events, manager, false)).toBe(true);
    expect(canUseProvider(events, { id: "a2", role: "advisor" }, false)).toBe(true);
    expect(canUseProvider(events, admin, false)).toBe(true);
    expect(canUseProvider(events, advisor, false)).toBe(false);
  });

  it("keeps a personal account to its owner, and only while personal keys are on", () => {
    const mine = provider({ owner_id: "a1" });
    expect(canUseProvider(mine, advisor, true)).toBe(true);
    expect(canUseProvider(mine, advisor, false)).toBe(false);
    expect(canUseProvider(mine, manager, true)).toBe(false);
    expect(canUseProvider(mine, admin, true)).toBe(false);
    expect(canUseProvider(mine, null, true)).toBe(false);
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
    settings.personalAiKeys = true;
    roles.a1 = "advisor";
    roles.m1 = "manager";
  });

  it("puts the default first and the person's own keys last, labelled", async () => {
    const models = await usableModels(supabase, "chat", "a1");
    expect(models.map((m) => m.label)).toEqual(["shared-1", "mine-1 (your key)"]);
  });

  it("offers a limited account only to those it is open to", async () => {
    expect((await usableModels(supabase, "chat", "m1")).map((m) => m.id)).toEqual(["shared-1", "events-1"]);
  });

  it("gives background work the shared accounts only", async () => {
    expect((await usableModels(supabase, "chat", null)).map((m) => m.id)).toEqual(["shared-1", "events-1"]);
  });

  it("drops personal keys while they are turned off", async () => {
    settings.personalAiKeys = false;
    expect((await usableModels(supabase, "chat", "a1")).map((m) => m.id)).toEqual(["shared-1"]);
  });
});
