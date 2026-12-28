import type { SupabaseClient } from "@supabase/supabase-js";
import { expect, it, vi } from "vitest";

vi.mock("@/lib/secrets", () => ({ getSecret: async (name: string) => `key for ${name}`, savedSecretNames: async () => new Set() }));
const { embeddingClient } = await import("@/lib/models");

/** A database whose tables answer any query with these rows. */
function db(tables: Record<string, unknown[]>) {
  return {
    from: (table: string) => {
      const query: Record<string, unknown> = { then: (done: (r: unknown) => unknown) => Promise.resolve({ data: tables[table] }).then(done) };
      for (const step of ["select", "order", "eq"]) query[step] = () => query;
      return query;
    },
  } as unknown as SupabaseClient;
}
const old = { id: "old", preset: "openai" };
const current = { id: "current", preset: "openai" };
const claude = { id: "claude", preset: "anthropic" };

it("searches knowledge with the key the default writing model uses", async () => {
  const client = await embeddingClient(db({ llm_providers: [old, current], llm_models: [{ llm_providers: current }, { llm_providers: old }] }));
  expect(client.apiKey).toBe("key for provider:current");
});

it("still finds an OpenAI key when Claude does the writing", async () => {
  const client = await embeddingClient(db({ llm_providers: [claude, old], llm_models: [{ llm_providers: claude }] }));
  expect(client.apiKey).toBe("key for provider:old");
});
