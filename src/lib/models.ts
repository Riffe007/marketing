import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import OpenAI from "openai";
import { ClaudeChat, OpenAIChat, OpenAIResponsesChat, type ChatClient } from "@/lib/ai/chat";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getSecret, savedSecretNames } from "@/lib/secrets";

export { PROVIDER_PRESETS } from "@/lib/provider-presets";

export type ProviderRow = {
  id: string;
  name: string;
  preset: string;
  base_url: string | null;
  key_env: string | null;
};

export const MODEL_KINDS = [
  { id: "chat", label: "Writing and chat" },
  { id: "image", label: "Images" },
  { id: "video", label: "Video" },
] as const;
export type ModelKind = (typeof MODEL_KINDS)[number]["id"];

export type ModelRow = {
  id: string;
  kind: ModelKind;
  label: string;
  model_id: string;
  provider_id: string;
  enabled: boolean;
  is_default: boolean;
  llm_providers: ProviderRow;
};

export const KEY_ENV_PATTERN = /^[A-Z0-9_]+_API_KEY$/;

export const providerSecret = (providerId: string) => `provider:${providerId}`;

export type KeySource = "hub" | "server" | "missing";

/** The provider's key: one saved in the hub wins, else the server variable. */
export async function providerKey(provider: ProviderRow): Promise<string | null> {
  const saved = await getSecret(providerSecret(provider.id));
  if (saved) return saved;
  if (provider.key_env && KEY_ENV_PATTERN.test(provider.key_env)) {
    return process.env[provider.key_env] || null;
  }
  return null;
}

export async function listProviders(supabase: SupabaseClient) {
  const { data } = await supabase.from("llm_providers").select("*").order("created_at");
  return (data ?? []) as ProviderRow[];
}

/** Providers with where each one's key comes from, for the Models screen. */
export async function listProvidersWithStatus(supabase: SupabaseClient) {
  const [providers, saved] = await Promise.all([
    listProviders(supabase),
    savedSecretNames("provider:"),
  ]);
  return providers.map((provider) => {
    const keySource: KeySource = saved.has(providerSecret(provider.id))
      ? "hub"
      : provider.key_env && KEY_ENV_PATTERN.test(provider.key_env) && process.env[provider.key_env]
        ? "server"
        : "missing";
    return { ...provider, keySource };
  });
}

export async function listModels(
  supabase: SupabaseClient,
  enabledOnly = false,
  kind?: ModelKind,
) {
  let query = supabase
    .from("llm_models")
    .select("*, llm_providers(*)")
    .order("is_default", { ascending: false })
    .order("created_at");
  if (enabledOnly) query = query.eq("enabled", true);
  if (kind) query = query.eq("kind", kind);
  const { data } = await query;
  return (data ?? []) as ModelRow[];
}

/**
 * A client with a time limit that fits inside a server request (Vercel stops a function after
 * 300 seconds), and a single retry, instead of the SDK's ten minutes and two retries.
 */
export function clientFor(provider: ProviderRow, apiKey: string) {
  return new OpenAI({ apiKey, baseURL: provider.base_url || undefined, timeout: 150_000, maxRetries: 1 });
}

/** Claude goes through Anthropic's own SDK; every other provider speaks OpenAI's API. */
export const isClaude = (provider: ProviderRow) => provider.preset === "anthropic";

/** Anthropic's client, with the same time limit and single retry as clientFor. */
export function claudeClientFor(apiKey: string) {
  return new Anthropic({ apiKey, timeout: 150_000, maxRetries: 1 });
}

/** A chat client for this provider. */
export function chatClientFor(provider: ProviderRow, apiKey: string): ChatClient {
  if (isClaude(provider)) return new ClaudeChat(claudeClientFor(apiKey));
  const client = clientFor(provider, apiKey);
  // OpenAI's current models take tools only through its Responses API. Compatible providers
  // (Gemini, OpenRouter, others) offer the older Chat Completions one.
  return provider.preset === "openai" && !provider.base_url ? new OpenAIResponsesChat(client) : new OpenAIChat(client);
}

/**
 * Checks a key by listing the provider's models, then asks `model` for a real reply: a key can be
 * accepted while the account has no credit or may not use the model.
 */
export async function testProviderKey(provider: ProviderRow, apiKey: string, model?: string) {
  if (isClaude(provider)) await claudeClientFor(apiKey).models.list();
  else await clientFor(provider, apiKey).models.list();
  if (model) {
    await chatClientFor(provider, apiKey).complete({ model, messages: [{ role: "user", content: "Reply with the word OK." }], timeoutMs: 45_000 });
  }
}

/** Every model this key can use, as the company lists them. */
export async function providerModels(provider: ProviderRow, apiKey: string): Promise<{ id: string; name: string }[]> {
  const models: { id: string; name: string }[] = [];
  if (isClaude(provider)) {
    for await (const m of claudeClientFor(apiKey).models.list()) models.push({ id: m.id, name: m.display_name });
    return models;
  }
  // Google puts "models/" before each ID.
  for await (const m of clientFor(provider, apiKey).models.list()) models.push({ id: m.id.replace(/^models\//, ""), name: m.id.replace(/^models\//, "") });
  return models.sort((a, b) => a.name.localeCompare(b.name));
}

export type ResolvedModel = { client: OpenAI; model: string; label: string };
export type ResolvedChat = { id: string; chat: ChatClient; model: string; label: string };

const KIND_NAMES: Record<ModelKind, string> = { chat: "AI", image: "image", video: "video" };

/** Picks the requested model of this kind, else the default (or first) one. */
export async function resolveModel(
  supabase: SupabaseClient,
  id?: string | null,
  kind: ModelKind = "chat",
): Promise<ResolvedModel & { id: string }> {
  const { row, apiKey } = await pickModel(supabase, id, kind);
  if (isClaude(row.llm_providers)) {
    throw new Error(`${row.label} is a Claude model, and Claude does not make ${KIND_NAMES[kind]}s. Choose an OpenAI model for this under Models.`);
  }
  return { id: row.id, client: clientFor(row.llm_providers, apiKey), model: row.model_id, label: row.label };
}

/** The chat model to write with: the requested one, else the default (or first). */
export async function resolveChat(supabase: SupabaseClient, id?: string | null): Promise<ResolvedChat> {
  const { row, apiKey } = await pickModel(supabase, id, "chat");
  return { id: row.id, chat: chatClientFor(row.llm_providers, apiKey), model: row.model_id, label: row.label };
}

export async function pickModel(supabase: SupabaseClient, id: string | null | undefined, kind: ModelKind) {
  const models = await listModels(supabase, true, kind);
  const row = (id && models.find((m) => m.id === id)) || models[0];
  if (!row) {
    throw new Error(`No ${KIND_NAMES[kind]} model is set up yet. An admin can add one under Models.`);
  }
  const apiKey = await providerKey(row.llm_providers);
  if (!apiKey) {
    throw new Error(
      `${row.label} is not ready: no API key has been saved for ${row.llm_providers.name}. An admin can add it under Models.`,
    );
  }
  return { row, apiKey };
}

/**
 * Knowledge base search always uses OpenAI embeddings, so it needs an OpenAI key. With more than
 * one OpenAI provider, the one the default writing model uses comes first: an older entry may hold
 * a key that no longer works.
 */
export async function embeddingClient(supabase: SupabaseClient): Promise<OpenAI> {
  const [models, providers] = await Promise.all([listModels(supabase, true, "chat"), listProviders(supabase)]);
  const openaiProvider = [...models.map((m) => m.llm_providers), ...providers].find((p) => p?.preset === "openai");
  const apiKey =
    (openaiProvider && (await providerKey(openaiProvider))) || process.env.OPENAI_API_KEY || null;
  if (!apiKey) {
    throw new Error(
      "The knowledge base needs an OpenAI key. An admin can add it under Models, on the OpenAI provider.",
    );
  }
  return new OpenAI({ apiKey, timeout: 60_000, maxRetries: 1 });
}
