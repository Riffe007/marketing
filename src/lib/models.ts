import OpenAI from "openai";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getSecret, savedSecretNames } from "@/lib/secrets";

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

/**
 * Provider presets for the "Add a provider" form. Every provider is called
 * through its OpenAI-compatible endpoint, so adding one is a single entry here.
 */
export const PROVIDER_PRESETS = [
  {
    id: "openai",
    name: "OpenAI",
    baseUrl: "",
    keyEnv: "OPENAI_API_KEY",
    example: "gpt-5-mini",
    keyHelp: "Create a key at platform.openai.com under API keys.",
  },
  {
    id: "anthropic",
    name: "Anthropic (Claude)",
    baseUrl: "https://api.anthropic.com/v1/",
    keyEnv: "ANTHROPIC_API_KEY",
    example: "claude-sonnet-5-5",
    keyHelp: "Create a key at console.anthropic.com under API keys.",
  },
  {
    id: "google",
    name: "Google (Gemini)",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai/",
    keyEnv: "GEMINI_API_KEY",
    example: "gemini-2.5-flash",
    keyHelp: "Create a key at aistudio.google.com.",
  },
  {
    id: "openrouter",
    name: "OpenRouter",
    baseUrl: "https://openrouter.ai/api/v1",
    keyEnv: "OPENROUTER_API_KEY",
    example: "meta-llama/llama-3.3-70b-instruct",
    keyHelp: "Create a key at openrouter.ai under Keys.",
  },
  {
    id: "custom",
    name: "Other (OpenAI-compatible)",
    baseUrl: "",
    keyEnv: "",
    example: "",
    keyHelp: "Use the key and base URL from the provider's documentation.",
  },
] as const;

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

export function clientFor(provider: ProviderRow, apiKey: string) {
  return new OpenAI({ apiKey, baseURL: provider.base_url || undefined });
}

export type ResolvedModel = { client: OpenAI; model: string; label: string };

const KIND_NAMES: Record<ModelKind, string> = { chat: "AI", image: "image", video: "video" };

/** Picks the requested model of this kind, else the default (or first) one. */
export async function resolveModel(
  supabase: SupabaseClient,
  id?: string | null,
  kind: ModelKind = "chat",
): Promise<ResolvedModel & { id: string }> {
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
  return { id: row.id, client: clientFor(row.llm_providers, apiKey), model: row.model_id, label: row.label };
}

/** Knowledge base search always uses OpenAI embeddings, so it needs the OpenAI provider's key. */
export async function embeddingClient(supabase: SupabaseClient): Promise<OpenAI> {
  const providers = await listProviders(supabase);
  const openaiProvider = providers.find((p) => p.preset === "openai");
  const apiKey =
    (openaiProvider && (await providerKey(openaiProvider))) || process.env.OPENAI_API_KEY || null;
  if (!apiKey) {
    throw new Error(
      "The knowledge base needs an OpenAI key. An admin can add it under Models, on the OpenAI provider.",
    );
  }
  return new OpenAI({ apiKey });
}
