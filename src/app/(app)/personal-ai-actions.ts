"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireProfile } from "@/lib/auth";
import { MODEL_KINDS, providerKey, providerSecret, testProviderKey, type ProviderRow } from "@/lib/models";
import { audit } from "@/lib/policy";
import { PERSONAL_PRESETS } from "@/lib/provider-presets";
import { SECRETS_SETUP_MESSAGE, deleteSecret, secretsAvailable, setSecret } from "@/lib/secrets";

/**
 * A person's own AI accounts: their key, used only for their own work. Every query runs as
 * the person, so the database's rules decide what they may touch; the key itself is written
 * with the server's access only after their ownership is checked.
 */

const text = (formData: FormData, name: string) => String(formData.get(name) ?? "").trim();
const back = (kind: "error" | "ok", message: string): never =>
  redirect(`/profile?${kind === "ok" ? "saved_ai" : "error"}=${encodeURIComponent(message)}#ai-keys`);
const message = (error: unknown, fallback: string) => (error instanceof Error ? error.message : fallback);

/** Only someone an admin has put on their own key may add or change one. */
async function personalSession() {
  const session = await requireProfile();
  if (session.profile.ai_key_mode !== "individual") {
    back("error", "You use SAVI's shared AI accounts. An admin can move you to your own key on the People screen.");
  }
  return session;
}

/**
 * One of the person's own accounts, or a way back with an error. Removing one is always allowed,
 * so nobody is stuck with a key they want gone, even after being moved back to shared accounts.
 */
async function ownProvider(formData: FormData, evenWhenOff = false) {
  const session = evenWhenOff ? await requireProfile() : await personalSession();
  const { data } = await session.supabase
    .from("llm_providers")
    .select("*")
    .eq("id", text(formData, "id"))
    .eq("owner_id", session.user.id)
    .maybeSingle();
  const provider = data as ProviderRow | null;
  if (!provider) return back("error", "That account no longer exists.");
  return { ...session, provider };
}

function kindFor(formData: FormData, preset: string) {
  const kind = MODEL_KINDS.find((k) => k.id === text(formData, "kind"))?.id ?? "chat";
  if (kind !== "chat" && preset === "anthropic") {
    back("error", "Claude writes and chats but does not make images or video. Use an OpenAI model for those.");
  }
  return kind;
}

export async function addPersonalProvider(formData: FormData) {
  const { supabase, user } = await personalSession();
  const preset = PERSONAL_PRESETS.find((p) => p.id === text(formData, "preset")) ?? PERSONAL_PRESETS[0];
  const name = text(formData, "name") || `${preset.name} (mine)`;
  const apiKey = text(formData, "api_key");
  const modelId = text(formData, "model_id");
  if (!apiKey) back("error", "Paste your API key.");
  if (!modelId) back("error", "Enter the model to use, for example " + (preset.example || "the provider's model name") + ".");
  if (!secretsAvailable()) back("error", SECRETS_SETUP_MESSAGE);
  const kind = kindFor(formData, preset.id);

  // Check the key before keeping anything, so a typo does not leave a broken account behind.
  const draft = { id: "", name, preset: preset.id, base_url: preset.baseUrl || null, key_env: null, owner_id: user.id, allowed_roles: [], allowed_users: [] };
  try {
    await testProviderKey(draft, apiKey);
  } catch (error) {
    back("error", `${preset.name} did not accept the key: ${message(error, "unknown error")}`);
  }

  const { data: provider, error } = await supabase
    .from("llm_providers")
    .insert({ name, preset: preset.id, base_url: preset.baseUrl || null, key_env: null, owner_id: user.id })
    .select("id")
    .single();
  if (error || !provider) return back("error", error?.message ?? "Could not add the account.");
  try {
    await setSecret(providerSecret(provider.id), apiKey);
  } catch (err) {
    await supabase.from("llm_providers").delete().eq("id", provider.id);
    return back("error", message(err, "Could not save the key."));
  }
  await supabase.from("llm_models").insert({
    provider_id: provider.id,
    model_id: modelId,
    kind,
    label: text(formData, "label") || modelId,
  });

  void audit(supabase, { actorId: user.id, type: "provider.personal.added", detail: { name, preset: preset.id } });
  revalidatePath("/profile");
  back("ok", `${name} is ready. Your AI work now uses it.`);
}

export async function updatePersonalProvider(formData: FormData) {
  const intent = text(formData, "intent");
  const { supabase, user, provider } = await ownProvider(formData, intent === "delete");

  if (intent === "save-key") {
    const apiKey = text(formData, "api_key");
    if (!apiKey) return back("error", "Paste the new key first.");
    try {
      await testProviderKey(provider, apiKey);
      await setSecret(providerSecret(provider.id), apiKey);
    } catch (error) {
      return back("error", `The key was not saved: ${message(error, "unknown error")}`);
    }
    void audit(supabase, { actorId: user.id, type: "provider.personal.key", detail: { name: provider.name } });
    revalidatePath("/profile");
    return back("ok", `New key saved for ${provider.name}.`);
  }

  if (intent === "test") {
    const apiKey = await providerKey(provider);
    if (!apiKey) return back("error", `${provider.name} has no key.`);
    try {
      await testProviderKey(provider, apiKey);
    } catch (error) {
      return back("error", `${provider.name} did not accept the key: ${message(error, "unknown error")}`);
    }
    return back("ok", `${provider.name} is connected and the key works.`);
  }

  if (intent === "delete") {
    const { error } = await supabase.from("llm_providers").delete().eq("id", provider.id);
    if (error) return back("error", error.message);
    await deleteSecret(providerSecret(provider.id));
    void audit(supabase, { actorId: user.id, type: "provider.personal.removed", detail: { name: provider.name } });
    revalidatePath("/profile");
    return back("ok", `${provider.name} and its key were removed.`);
  }
}

export async function addPersonalModel(formData: FormData) {
  const { supabase, provider } = await ownProvider(formData);
  const modelId = text(formData, "model_id");
  if (!modelId) return back("error", "Enter the model ID.");
  const kind = kindFor(formData, provider.preset);
  const { error } = await supabase
    .from("llm_models")
    .insert({ provider_id: provider.id, model_id: modelId, kind, label: text(formData, "label") || modelId });
  if (error) return back("error", error.message);
  revalidatePath("/profile");
  back("ok", `${modelId} added.`);
}

export async function removePersonalModel(formData: FormData) {
  const { supabase, user } = await personalSession();
  const id = text(formData, "model");
  const { data } = await supabase.from("llm_models").select("id, llm_providers(owner_id)").eq("id", id).maybeSingle();
  const owner = (data?.llm_providers as unknown as { owner_id: string | null } | null)?.owner_id;
  if (!data || owner !== user.id) return back("error", "That model no longer exists.");
  const { error } = await supabase.from("llm_models").delete().eq("id", id);
  if (error) return back("error", error.message);
  revalidatePath("/profile");
  back("ok", "Model removed.");
}
