import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import OpenAI from "openai";
import { ClaudeChat, OpenAIChat, type ChatClient } from "@/lib/ai/chat";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Role } from "@/lib/policy";
import { getSecret, savedSecretNames } from "@/lib/secrets";
import { createAdminClient } from "@/lib/supabase/admin";

export { PROVIDER_PRESETS } from "@/lib/provider-presets";

export type ProviderRow = {
  id: string;
  name: string;
  preset: string;
  base_url: string | null;
  key_env: string | null;
  /** Set on a personal account: only this person may use it. */
  owner_id: string | null;
  /** Shared accounts only: who may use it. Both empty means everyone. */
  allowed_roles: string[];
  allowed_users: string[];
};

/**
 * Who is asking for a model: a person, or null for the hub's own background work. An admin puts
 * each person on SAVI's shared accounts or on their own key ("individual").
 */
export type ModelUser = { id: string; role: Role; mode: "shared" | "individual" } | null;

export const isPersonal = (provider: Pick<ProviderRow, "owner_id">) => Boolean(provider.owner_id);

/**
 * The same rule as the database's can_use_provider. Background work (no person) uses shared
 * accounts only. Someone an admin has on their own key uses only their own accounts; everyone
 * else uses the shared ones they are allowed (admins: all of them).
 */
export function canUseProvider(provider: ProviderRow, user: ModelUser): boolean {
  if (provider.owner_id) return user !== null && user.mode === "individual" && provider.owner_id === user.id;
  if (!user) return true;
  if (user.mode === "individual") return false;
  const roles = provider.allowed_roles ?? [];
  const users = provider.allowed_users ?? [];
  if (roles.length === 0 && users.length === 0) return true;
  return user.role === "admin" || roles.includes(user.role) || users.includes(user.id);
}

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

/** The provider's key: one saved in the hub wins, else the server variable (shared accounts only). */
export async function providerKey(provider: ProviderRow): Promise<string | null> {
  const saved = await getSecret(providerSecret(provider.id));
  if (saved) return saved;
  if (!provider.owner_id && provider.key_env && KEY_ENV_PATTERN.test(provider.key_env)) {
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
      : !provider.owner_id && provider.key_env && KEY_ENV_PATTERN.test(provider.key_env) && process.env[provider.key_env]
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

/** Looks up a person's role, for choosing which models they may use. */
export async function modelUser(userId: string | null): Promise<ModelUser> {
  if (!userId) return null;
  const db = createAdminClient();
  const { data } = db
    ? await db.from("profiles").select("role, ai_key_mode").eq("id", userId).maybeSingle()
    : { data: null };
  return {
    id: userId,
    role: (data?.role as Role | undefined) ?? "advisor",
    mode: data?.ai_key_mode === "individual" ? "individual" : "shared",
  };
}

/**
 * The switched-on models of a kind that this person may use: the default first, then shared
 * ones, then their personal ones. userId null means the hub's own background work.
 */
export async function usableModels(supabase: SupabaseClient, kind: ModelKind, userId: string | null) {
  const [models, user] = await Promise.all([listModels(supabase, true, kind), modelUser(userId)]);
  return models
    .filter((m) => canUseProvider(m.llm_providers, user))
    .sort((a, b) => Number(b.is_default) - Number(a.is_default) || Number(isPersonal(a.llm_providers)) - Number(isPersonal(b.llm_providers)))
    .map((m) => (isPersonal(m.llm_providers) ? { ...m, label: `${m.label} (your key)` } : m));
}

/** "Everyone", or who a shared account is limited to, for the screens. */
export const ROLE_GROUPS: Record<Role, string> = {
  advisor: "Advisors",
  manager: "Managers",
  board: "Board members",
  admin: "Admins",
};

export function accessSummary(provider: ProviderRow, names: Map<string, string>) {
  const roles = provider.allowed_roles ?? [];
  const users = provider.allowed_users ?? [];
  if (!roles.length && !users.length) return "Everyone";
  const parts = [
    ...roles.map((r) => ROLE_GROUPS[r as Role] ?? r),
    ...users.map((u) => names.get(u) ?? "a former member"),
  ];
  return `Admins and ${parts.join(", ")}`;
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
  return isClaude(provider) ? new ClaudeChat(claudeClientFor(apiKey)) : new OpenAIChat(clientFor(provider, apiKey));
}

/** Checks a key by listing the provider's models. */
export async function testProviderKey(provider: ProviderRow, apiKey: string) {
  if (isClaude(provider)) await claudeClientFor(apiKey).models.list();
  else await clientFor(provider, apiKey).models.list();
}

export type ResolvedModel = { client: OpenAI; model: string; label: string };
export type ResolvedChat = { id: string; chat: ChatClient; model: string; label: string };

const KIND_NAMES: Record<ModelKind, string> = { chat: "AI", image: "image", video: "video" };

/** Picks the requested model of this kind, else the default (or first) one. */
export async function resolveModel(
  supabase: SupabaseClient,
  id: string | null | undefined,
  kind: ModelKind,
  userId: string | null,
): Promise<ResolvedModel & { id: string }> {
  const { row, apiKey } = await pickModel(supabase, id, kind, userId);
  if (isClaude(row.llm_providers)) {
    throw new Error(`${row.label} is a Claude model, and Claude does not make ${KIND_NAMES[kind]}s. Choose an OpenAI model for this under Models.`);
  }
  return { id: row.id, client: clientFor(row.llm_providers, apiKey), model: row.model_id, label: row.label };
}

/** The chat model to write with: the requested one, else the default (or first). */
export async function resolveChat(
  supabase: SupabaseClient,
  id: string | null | undefined,
  userId: string | null,
): Promise<ResolvedChat> {
  const { row, apiKey } = await pickModel(supabase, id, "chat", userId);
  return { id: row.id, chat: chatClientFor(row.llm_providers, apiKey), model: row.model_id, label: row.label };
}

/** The exact model a job was started with, whoever may use it now (to finish that job). */
export async function resolveModelById(db: SupabaseClient, id: string): Promise<ResolvedModel> {
  const { data } = await db.from("llm_models").select("*, llm_providers(*)").eq("id", id).maybeSingle();
  const row = data as ModelRow | null;
  if (!row) throw new Error("The model this was made with has been removed.");
  const apiKey = await providerKey(row.llm_providers);
  if (!apiKey) throw new Error(`${row.label} has no API key any more.`);
  return { client: clientFor(row.llm_providers, apiKey), model: row.model_id, label: row.label };
}

/** The requested model if this person may use it, else the first they may use. */
async function pickModel(supabase: SupabaseClient, id: string | null | undefined, kind: ModelKind, userId: string | null) {
  const models = await usableModels(supabase, kind, userId);
  const row = (id && models.find((m) => m.id === id)) || models[0];
  if (!row) {
    const user = await modelUser(userId);
    throw new Error(
      user?.mode === "individual"
        ? `You are set up to use your own AI key, and none of your accounts has a ${KIND_NAMES[kind]} model. Add one on your profile, under "Your own AI key".`
        : `No ${KIND_NAMES[kind]} model is available to you yet. An admin can add one under AI models.`,
    );
  }
  const apiKey = await providerKey(row.llm_providers);
  if (!apiKey) {
    throw new Error(
      `${row.label} is not ready: no API key has been saved for ${row.llm_providers.name}. An admin can add it under Models.`,
    );
  }
  return { row, apiKey };
}

/** Knowledge base search always uses OpenAI embeddings, so it needs the OpenAI provider's key. */
export async function embeddingClient(supabase: SupabaseClient): Promise<OpenAI> {
  // Shared accounts only, preferring one open to everyone: search serves the whole hub.
  const shared = (await listProviders(supabase)).filter((p) => p.preset === "openai" && !p.owner_id);
  const openaiProvider =
    shared.find((p) => !(p.allowed_roles ?? []).length && !(p.allowed_users ?? []).length) ?? shared[0];
  const apiKey =
    (openaiProvider && (await providerKey(openaiProvider))) || process.env.OPENAI_API_KEY || null;
  if (!apiKey) {
    throw new Error(
      "The knowledge base needs an OpenAI key. An admin can add it under Models, on the OpenAI provider.",
    );
  }
  return new OpenAI({ apiKey, timeout: 60_000, maxRetries: 1 });
}
