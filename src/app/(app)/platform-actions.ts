"use server";

import type { SupabaseClient } from "@supabase/supabase-js";
import { canMake, suits } from "@/lib/provider-presets";
import { syncMailchimpLists } from "@/lib/newsletters/mailchimp";
import { TRACKING_SECRET } from "@/lib/newsletters/tracking";
import { createAdminClient } from "@/lib/supabase/admin";
import { forgetSalesforceData } from "@/lib/salesforce";
import { SOCIAL_CONNECTIONS, forgetSocialAccount, isSocial, socialCallbackUrl, startState } from "@/lib/social";
import { aiProblem } from "@/lib/ai/errors";
import { randomBytes } from "node:crypto";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { AGENT_EMOJIS, ICON_COLORS } from "@/lib/apps";
import { requireProfile, type Profile } from "@/lib/auth";
import {
  AUTH_TYPES,
  METHODS,
  PARAM_ROWS,
  apiKeyFor,
  checkApiUrl,
  type ApiParam,
} from "@/lib/custom-apis";
import { getIntegration } from "@/lib/integrations";
import type { IntegrationDef } from "@/lib/integrations/types";
import { auth as mcpAuth } from "@modelcontextprotocol/sdk/client/auth.js";
import { listMcpTools, mcpClientKeyFor, mcpKeyFor, oauthProviderFor, type McpServer } from "@/lib/mcp";
import { mcpOAuthKeyFor, safeFetch } from "@/lib/mcp-oauth";
import {
  MODEL_KINDS,
  PROVIDER_PRESETS,
  listModels,
  listProviders,
  providerModels,
  testProviderKey,
  providerKey,
  providerSecret,
  type ModelKind,
  type ProviderRow,
} from "@/lib/models";
import { audit, can, type Capability } from "@/lib/policy";
import {
  SECRETS_SETUP_MESSAGE,
  deleteSecret,
  getJsonSecret,
  secretsAvailable,
  setSecret,
} from "@/lib/secrets";
import { loadToolbox } from "@/lib/tools";

const text = (formData: FormData, name: string) => String(formData.get(name) ?? "").trim();
const back = (path: string, kind: "error" | "ok", message: string) =>
  redirect(`${path}?${kind}=${encodeURIComponent(message)}`);
const message = (error: unknown, fallback: string) =>
  error instanceof Error ? error.message : fallback;

async function requireCapability(capability: Capability, path: string) {
  const session = await requireProfile();
  if (!can(session.profile, capability)) back(path, "error", "You do not have permission to change this.");
  return session;
}

// AI providers and models ----------------------------------------------------

function checkBaseUrl(baseUrl: string): string | null {
  if (!baseUrl) return null;
  try {
    const url = new URL(baseUrl);
    const local = url.hostname === "localhost" || url.hostname === "127.0.0.1";
    return url.protocol === "https:" || local ? null : "The base URL must start with https://";
  } catch {
    return "The base URL is not a valid web address.";
  }
}

/** Adds a company's recommended models that are not there yet. The hub's first writing model becomes the default. */
async function addRecommended(supabase: SupabaseClient, providerId: string, presetId: string): Promise<string[]> {
  const recommended = PROVIDER_PRESETS.find((p) => p.id === presetId)?.recommended ?? [];
  const existing = await listModels(supabase);
  let hasDefault = existing.some((m) => m.is_default);
  const added: string[] = [];
  for (const { kind, modelId, label } of recommended) {
    if (existing.some((m) => m.provider_id === providerId && m.model_id === modelId)) continue;
    const isDefault = kind === "chat" && !hasDefault;
    const { error } = await supabase.from("llm_models").insert({ provider_id: providerId, model_id: modelId, label, kind, is_default: isDefault });
    if (error) throw new Error(error.message);
    hasDefault ||= isDefault;
    added.push(label);
  }
  return added;
}

/** Why a key does not work, or null. `rejected` means the company did not recognise it at all. */
async function keyProblem(provider: ProviderRow, apiKey: string, model?: string): Promise<{ text: string; rejected: boolean } | null> {
  try {
    await testProviderKey(provider, apiKey, model);
    return null;
  } catch (error) {
    return { text: aiProblem(error, true) ?? message(error, "The test failed."), rejected: (error as { status?: number }).status === 401 };
  }
}

export async function addProvider(formData: FormData) {
  const { supabase, user } = await requireCapability("models.manage", "/models");
  const preset = PROVIDER_PRESETS.find((p) => p.id === text(formData, "preset")) ?? PROVIDER_PRESETS[0];
  const custom = preset.id === "custom";
  const name = (custom && text(formData, "name")) || preset.name;
  const baseUrl = custom ? text(formData, "base_url") : preset.baseUrl;
  const apiKey = text(formData, "api_key");

  if (custom && !baseUrl) back("/models", "error", "Enter the company's base URL.");
  const urlProblem = checkBaseUrl(baseUrl);
  if (urlProblem) back("/models", "error", urlProblem);
  if (!apiKey) back("/models", "error", "Paste the API key first.");
  if (!secretsAvailable()) back("/models", "error", SECRETS_SETUP_MESSAGE);
  if (!custom && (await listProviders(supabase)).some((p) => p.preset === preset.id)) {
    back("/models", "error", `${preset.name} is already in the list. Paste the new key in its box and press Save key.`);
  }

  const values = { name, preset: preset.id, base_url: baseUrl || null, key_env: preset.keyEnv || null };
  // A key the company does not recognise is not kept. Anything else (no credit yet, say) is: most
  // companies show a key only once.
  const problem = await keyProblem({ id: "", ...values }, apiKey, preset.recommended.find((m) => m.kind === "chat")?.modelId);
  if (problem?.rejected) back("/models", "error", `${name} did not recognise that key. Copy the whole key and try again.`);

  const { data: provider, error } = await supabase.from("llm_providers").insert(values).select("id").single();
  if (error || !provider) return back("/models", "error", error?.message ?? "Could not add it.");
  let added: string[];
  try {
    await setSecret(providerSecret(provider.id), apiKey);
    added = await addRecommended(supabase, provider.id, preset.id);
  } catch (error) {
    return back("/models", "error", message(error, "Could not save the key."));
  }

  void audit(supabase, { actorId: user.id, type: "provider.added", detail: { name, keySaved: true } });
  revalidatePath("/", "layout");
  if (problem) back("/models", "error", `${name} was added, but it is not working yet. ${problem.text}`);
  back("/models", "ok", `${name} is connected.${added.length ? ` Added ${added.join(" and ")}. To write with one of them, press Make default.` : " Now choose a model below."}`);
}

/** The company's own list of models for this use, so an admin picks one instead of typing its ID. */
export async function availableModels(providerId: string, kind: ModelKind): Promise<{ models: { id: string; name: string }[]; error?: string }> {
  const { supabase } = await requireCapability("models.manage", "/models");
  const provider = (await listProviders(supabase)).find((p) => p.id === providerId);
  const apiKey = provider && (await providerKey(provider));
  if (!provider || !apiKey) return { models: [], error: "Save this company's key first to see its models." };
  try {
    return { models: (await providerModels(provider, apiKey)).filter((m) => suits(m.id, kind)) };
  } catch (error) {
    return { models: [], error: aiProblem(error, true) ?? "The list could not be loaded. Type the model's ID instead." };
  }
}

export async function updateProvider(formData: FormData) {
  const { supabase, user } = await requireCapability("models.manage", "/models");
  const id = text(formData, "id");
  const intent = text(formData, "intent");
  const { data } = await supabase.from("llm_providers").select("*").eq("id", id).maybeSingle();
  const provider = data as ProviderRow | null;
  if (!provider) return back("/models", "error", "That provider no longer exists.");

  if (intent === "save-key") {
    const apiKey = text(formData, "api_key");
    if (!apiKey) return back("/models", "error", "Paste the API key first.");
    try {
      await setSecret(providerSecret(id), apiKey);
    } catch (error) {
      return back("/models", "error", message(error, "Could not save the key."));
    }
    void audit(supabase, { actorId: user.id, type: "provider.key.saved", detail: { name: provider.name } });
    let models = (await listModels(supabase)).filter((m) => m.provider_id === id);
    if (!models.length) {
      await addRecommended(supabase, id, provider.preset);
      models = (await listModels(supabase)).filter((m) => m.provider_id === id);
    }
    const problem = await keyProblem(provider, apiKey, models.find((m) => m.enabled && m.kind === "chat")?.model_id);
    revalidatePath("/", "layout");
    if (problem) return back("/models", "error", `The key was saved for ${provider.name}, but it is not working. ${problem.text}`);
    return back("/models", "ok", `Key saved for ${provider.name}, and it works.`);
  }

  if (intent === "test") {
    // A key typed into the box is tested as-is, so it can be checked before saving.
    const apiKey = text(formData, "api_key") || (await providerKey(provider));
    if (!apiKey) return back("/models", "error", `${provider.name} has no API key yet.`);
    let outcome: { kind: "ok" | "error"; text: string };
    try {
      const model = (await listModels(supabase, true, "chat")).find((m) => m.provider_id === provider.id);
      await testProviderKey(provider, apiKey, model?.model_id);
      outcome = {
        kind: "ok",
        text: model ? `${provider.name} is working: ${model.label} answered.` : `${provider.name} accepted the key. Add a writing model to use it.`,
      };
    } catch (error) {
      outcome = { kind: "error", text: `${provider.name}: ${aiProblem(error, true) ?? message(error, "The test failed.")}` };
    }
    return back("/models", outcome.kind, outcome.text);
  }

  if (intent === "remove-key") {
    await deleteSecret(providerSecret(id));
    void audit(supabase, { actorId: user.id, type: "provider.key.removed", detail: { name: provider.name } });
    revalidatePath("/models");
    return back("/models", "ok", `Key removed for ${provider.name}.`);
  }

  if (intent === "delete") {
    const { error } = await supabase.from("llm_providers").delete().eq("id", id);
    if (error) return back("/models", "error", error.message);
    await deleteSecret(providerSecret(id));
    void audit(supabase, { actorId: user.id, type: "provider.removed", detail: { name: provider.name } });
    revalidatePath("/models");
    return back("/models", "ok", `${provider.name} and its models were removed.`);
  }
}

export async function addModel(formData: FormData) {
  const { supabase } = await requireCapability("models.manage", "/models");
  const providerId = text(formData, "provider_id");
  const modelId = text(formData, "model_id");
  const label = text(formData, "label") || modelId;
  const kind = MODEL_KINDS.find((k) => k.id === text(formData, "kind"))?.id ?? "chat";
  if (!providerId || !modelId) back("/models", "error", "Choose a provider and enter the model ID.");
  const { data: provider } = await supabase.from("llm_providers").select("preset").eq("id", providerId).maybeSingle();
  if (!canMake(provider?.preset ?? "custom", kind)) {
    back("/models", "error", kind === "video" ? "Videos are made with Google. Add Google first." : "Claude writes and chats but does not make images. Use an OpenAI model for those.");
  }

  // The first writing model becomes the default one.
  const { count } = await supabase
    .from("llm_models")
    .select("id", { count: "exact", head: true })
    .eq("kind", "chat");
  const { error } = await supabase.from("llm_models").insert({
    provider_id: providerId,
    model_id: modelId,
    label,
    kind,
    is_default: kind === "chat" && !count,
  });
  if (error) back("/models", "error", error.message);

  revalidatePath("/", "layout");
  back("/models", "ok", `${label} added.`);
}

export async function updateModel(formData: FormData) {
  const { supabase } = await requireCapability("models.manage", "/models");
  const id = text(formData, "id");
  const intent = text(formData, "intent");

  if (intent === "default") {
    // Two steps because only one row may be the default at a time.
    await supabase.from("llm_models").update({ is_default: false }).eq("is_default", true);
    await supabase.from("llm_models").update({ is_default: true, enabled: true }).eq("id", id);
  } else if (intent === "enable" || intent === "disable") {
    await supabase.from("llm_models").update({ enabled: intent === "enable" }).eq("id", id);
  } else if (intent === "delete") {
    await supabase.from("llm_models").delete().eq("id", id);
  }
  revalidatePath("/models");
}

// Built-in integrations -------------------------------------------------------

const integrationSecret = (id: string) => `integration:${id}`;

type IntegrationRow = { requested_by: string | null; status: string };

/**
 * Reads the form, keeping saved values for secret fields left blank. Admins connect any
 * integration; anyone else only requests one marked requestable, or changes their own request.
 */
async function mergedConfig(formData: FormData) {
  const session = await requireCapability("integrations.request", "/integrations");
  const integration = getIntegration(text(formData, "id"));
  if (!integration) return back("/integrations", "error", "Unknown integration.");
  const isAdmin = can(session.profile, "integrations.manage");
  const { data } = await session.supabase
    .from("integration_connections")
    .select("requested_by, status")
    .eq("id", integration.id)
    .maybeSingle();
  const row = data as IntegrationRow | null;
  if (!isAdmin) {
    if (!integration.requestable) return back("/integrations", "error", `Only an admin can connect ${integration.name}.`);
    if (row && !mayEdit(session.profile, session.user.id, row)) {
      return back("/integrations", "error", `${integration.name} is already connected or requested. Only an admin can change it.`);
    }
  }

  // Saved credentials fill blank fields only for whoever may change them.
  const saved = isAdmin || row ? await getJsonSecret(integrationSecret(integration.id)) : {};
  const plain: Record<string, string> = {};
  const secret: Record<string, string> = {};
  for (const field of integration.fields) {
    const value = text(formData, field.key) || (field.secret ? (saved[field.key] ?? "") : "");
    if (!value && !field.optional) {
      return back("/integrations", "error", `${integration.name}: "${field.label}" is required.`);
    }
    if (value) (field.secret ? secret : plain)[field.key] = value;
  }

  // A browser that fills in the person's own sign-in puts their email here.
  const mixedUp = integration.fields.find((f) => /_id$/.test(f.key) && plain[f.key]?.includes("@"));
  if (mixedUp) return back("/integrations", "error", `${integration.name}: that is an email address, not the ${mixedUp.label}. Clear both boxes and paste the values again.`);
  const problem = integration.validate?.({ ...plain, ...secret });
  if (problem) return back("/integrations", "error", `${integration.name}: ${problem}`);

  return { ...session, integration, plain, secret, row, isAdmin };
}

export async function saveIntegration(formData: FormData) {
  const { supabase, user, integration, plain, secret, row, isAdmin } = await mergedConfig(formData);
  const now = new Date().toISOString();

  if (!isAdmin) {
    // The request is written first, so the database's rules decide before any credential is stored.
    const values = { config: plain, enabled: false, status: "pending", reviewed_by: null, reviewed_at: null, updated_at: now };
    const { data, error } = row
      ? await supabase.from("integration_connections").update(values).eq("id", integration.id).select("id")
      : await supabase.from("integration_connections").insert({ id: integration.id, requested_by: user.id, ...values }).select("id");
    if (error?.code === "23505") {
      return back("/integrations", "error", `Someone has already asked for ${integration.name}. An approver can decide on it.`);
    }
    if (error || !data?.length) return back("/integrations", "error", error?.message ?? "Could not send the request.");
    try {
      await setSecret(integrationSecret(integration.id), JSON.stringify(secret));
    } catch (error) {
      return back("/integrations", "error", message(error, "Could not save the credentials."));
    }
    void audit(supabase, { actorId: user.id, type: "integration.requested", detail: { id: integration.id } });
    revalidatePath("/", "layout");
    return back("/integrations", "ok", `${integration.name} was sent for approval. It works once an approver approves it.`);
  }

  try {
    await setSecret(integrationSecret(integration.id), JSON.stringify(secret));
  } catch (error) {
    return back("/integrations", "error", message(error, "Could not save the credentials."));
  }
  if (integration.id === "mailchimp") {
    // Mailchimp's keys last a year, so the day a new one is pasted is kept for the reminder.
    const { data: before } = await supabase.from("integration_connections").select("config").eq("id", "mailchimp").maybeSingle();
    const since = (before?.config as { key_saved_at?: string } | null)?.key_saved_at;
    plain.key_saved_at = text(formData, "api_key") || !since ? now : since;
  }
  const { error } = await supabase.from("integration_connections").upsert({
    id: integration.id,
    config: plain,
    enabled: true,
    // An admin's connection works straight away, and connecting a request approves it.
    status: "approved",
    reviewed_by: user.id,
    reviewed_at: now,
    review_note: null,
    updated_at: now,
  });
  if (error) back("/integrations", "error", error.message);

  void audit(supabase, { actorId: user.id, type: "integration.connected", detail: { id: integration.id } });
  if (integration.id === "mailchimp") {
    try {
      const count = await syncMailchimpLists(createAdminClient()!);
      revalidatePath("/", "layout");
      return back("/integrations", "ok", `Mailchimp connected. ${count === 1 ? "1 audience is" : `${count} audiences are`} now under Mailing lists.`);
    } catch (error) {
      return back("/integrations", "error", `Mailchimp was saved, but its audiences could not be read. ${message(error, "")}`.trim());
    }
  }
  revalidatePath("/", "layout");
  back("/integrations", "ok", `${integration.name} connected.`);
}

export async function testIntegration(formData: FormData) {
  const { integration, plain, secret } = await mergedConfig(formData);
  if (!integration.test) return back("/integrations", "ok", "Nothing to test for this integration.");
  await runIntegrationTest(integration, { ...plain, ...secret });
}

/** Approvers test a request with what the requester saved, before deciding. */
export async function testIntegrationRequest(formData: FormData) {
  const { supabase } = await requireCapability("integrations.approve", "/integrations");
  const integration = getIntegration(text(formData, "id"));
  if (!integration?.test) return back("/integrations", "ok", "Nothing to test for this integration.");
  const { data: row } = await supabase
    .from("integration_connections")
    .select("config")
    .eq("id", integration.id)
    .maybeSingle();
  if (!row) return back("/integrations", "error", `${integration.name} has not been requested.`);
  const secrets = await getJsonSecret(integrationSecret(integration.id));
  await runIntegrationTest(integration, { ...(row.config as Record<string, string>), ...secrets });
}

async function runIntegrationTest(integration: IntegrationDef, config: Record<string, string>) {
  let outcome: { kind: "ok" | "error"; text: string };
  try {
    outcome = { kind: "ok", text: `${integration.name}: ${await integration.test!(config)}` };
  } catch (error) {
    outcome = { kind: "error", text: `${integration.name}: ${message(error, "The test failed.")}` };
  }
  back("/integrations", outcome.kind, outcome.text);
}

/** Sends an admin to Facebook, LinkedIn or Salesforce to sign in; /api/social/callback finishes it. */
export async function startSocialSignIn(formData: FormData) {
  const { supabase, user } = await requireCapability("integrations.manage", "/integrations");
  const id = text(formData, "id");
  if (!isSocial(id)) return back("/integrations", "error", "Unknown integration.");
  const { data: row } = await supabase.from("integration_connections").select("config").eq("id", id).maybeSingle();
  const config: Record<string, string> = row ? { ...(row.config as Record<string, string>), ...(await getJsonSecret(integrationSecret(id))) } : {};
  if (!config.client_id) return back("/integrations", "error", "Save the ID and secret first, then sign in.");
  let address: string;
  try {
    const { state, verifier } = await startState(id, user.id);
    address = SOCIAL_CONNECTIONS[id].authorizeUrl(config, socialCallbackUrl(), state, verifier);
  } catch (error) {
    return back("/integrations", "error", message(error, "The sign-in could not be started."));
  }
  redirect(address);
}

/** Admins disconnect any integration; a requester withdraws their own request. */
export async function disconnectIntegration(formData: FormData) {
  const { supabase, user, profile } = await requireCapability("integrations.request", "/integrations");
  const id = text(formData, "id");
  const isAdmin = can(profile, "integrations.manage");
  const { data } = await supabase.from("integration_connections").select("requested_by, status").eq("id", id).maybeSingle();
  if (!isAdmin && !mayEdit(profile, user.id, data as IntegrationRow | null)) {
    return back("/integrations", "error", "Only an admin can disconnect this.");
  }
  const { data: removed } = await supabase.from("integration_connections").delete().eq("id", id).select("id");
  if (!removed?.length) return back("/integrations", "error", "It could not be removed.");
  await deleteSecret(integrationSecret(id));
  if (isSocial(id)) await forgetSocialAccount(id);
  if (id === "salesforce") await forgetSalesforceData();
  if (id === "resend") await deleteSecret(TRACKING_SECRET);
  void audit(supabase, { actorId: user.id, type: isAdmin ? "integration.disconnected" : "integration.withdrawn", detail: { id } });
  revalidatePath("/", "layout");
  back("/integrations", "ok", isAdmin ? "Disconnected." : "Request withdrawn.");
}

// Connections: anyone may request one; it works once an approver approves it ----------

type Connection = { requested_by: string | null; status: string };

/** Admins change any connection; others only their own request, until it is approved. */
function mayEdit(profile: Profile, userId: string, row: Connection | null) {
  if (!row) return false;
  return can(profile, "integrations.manage") || (row.requested_by === userId && row.status !== "approved");
}

/** Approvers decide on requests. The database refuses anyone else, and own requests while someone else could decide. */
export async function reviewConnection(formData: FormData) {
  const { supabase, user } = await requireCapability("integrations.approve", "/approvals");
  const rawKind = text(formData, "kind");
  const kind = rawKind === "api" || rawKind === "integration" ? rawKind : "mcp";
  const id = text(formData, "id");
  const decision = text(formData, "decision") === "approved" ? "approved" : "declined";
  const note = text(formData, "note").slice(0, 1000);
  const { error } =
    kind === "integration"
      ? await supabase.rpc("review_builtin_integration", { target: id, decision, note })
      : await supabase.rpc("review_integration", { kind, target: id, decision, note });
  if (error) back("/approvals", "error", error.message);
  void audit(supabase, { actorId: user.id, type: `connection.${decision}`, detail: { kind, id, note } });
  revalidatePath("/", "layout");
  back("/approvals", "ok", decision === "approved" ? "Approved. It is now available to Chat and agents." : "Declined with your note.");
}

// Apps connected over MCP ----------------------------------------------------------

/**
 * Supabase's MCP server can run SQL, so a connection to it must stay read-only, be limited to
 * one project, and never be the hub's own database, where it would bypass the hub's rules.
 */
function checkSupabaseMcp(address: string): string | null {
  let url: URL;
  try {
    url = new URL(address);
  } catch {
    return null;
  }
  if (url.hostname !== "mcp.supabase.com") return null;
  const ref = url.searchParams.get("project_ref") ?? "";
  if (url.searchParams.get("read_only") !== "true") return "A Supabase connection must keep read_only=true in its address.";
  if (!/^[a-z0-9]{10,40}$/.test(ref)) return "Add the Supabase project's ID after project_ref= in the address.";
  const hubRef = new URL(process.env.NEXT_PUBLIC_SUPABASE_URL ?? "https://none").hostname.split(".")[0];
  if (ref === hubRef) return "That is the hub's own database. Connect a different Supabase project.";
  return null;
}

export async function addMcpServer(formData: FormData) {
  const { supabase, user, profile } = await requireCapability("integrations.request", "/integrations");
  const isAdmin = can(profile, "integrations.manage");
  const name = text(formData, "name").slice(0, 60);
  const url = text(formData, "url");
  const key = text(formData, "key");
  const authType = text(formData, "auth_type") === "oauth" ? "oauth" : "key";
  const clientId = text(formData, "client_id");
  const clientSecret = text(formData, "client_secret");
  if (!name) back("/integrations", "error", "Give the app a name.");
  try {
    checkApiUrl(url);
  } catch (error) {
    return back("/integrations", "error", message(error, "Check the web address."));
  }
  const supabaseProblem = checkSupabaseMcp(url);
  if (supabaseProblem) back("/integrations", "error", supabaseProblem);
  if ((key || authType === "oauth") && !secretsAvailable()) back("/integrations", "error", SECRETS_SETUP_MESSAGE);

  const { data, error } = await supabase
    .from("mcp_servers")
    .insert({
      name,
      url,
      description: text(formData, "description").slice(0, 300) || null,
      auth_type: authType,
      oauth_scope: authType === "oauth" ? text(formData, "scope").slice(0, 1000) || null : null,
      // An admin's connection works straight away; anyone else's is a request for an approver.
      ...(isAdmin
        ? { status: "approved", reviewed_by: user.id, reviewed_at: new Date().toISOString() }
        : { status: "pending", enabled: false }),
    })
    .select("*")
    .single();
  if (error || !data) return back("/integrations", "error", error?.message ?? "Could not add the app.");
  if (authType === "key" && key) await setSecret(mcpKeyFor(data.id), key);
  if (authType === "oauth" && clientId) {
    await setSecret(mcpClientKeyFor(data.id), JSON.stringify({ client_id: clientId, client_secret: clientSecret }));
  }
  void audit(supabase, { actorId: user.id, type: isAdmin ? "mcp.added" : "mcp.requested", detail: { name, url, authType } });
  revalidatePath("/", "layout");
  if (!isAdmin) {
    return back("/integrations", "ok", `${name} was sent for approval. It works once an approver approves it.`);
  }
  if (authType === "oauth") return back("/integrations", "ok", `${name} added. Now click "Sign in" on it.`);

  // Check it straight away, so a wrong address or key shows up now rather than in a chat.
  let outcome: { kind: "ok" | "error"; text: string };
  try {
    const tools = await listMcpTools(data as McpServer);
    outcome = { kind: "ok", text: `${name} is connected with ${tools.length} tool${tools.length === 1 ? "" : "s"}.` };
  } catch (error) {
    outcome = { kind: "error", text: `${name} was added but could not be reached: ${message(error, "unknown error")}` };
  }
  back("/integrations", outcome.kind, outcome.text);
}

/** Starts signing the hub in to an app that uses OAuth; the admin finishes it on the app's own page. */
export async function startMcpSignIn(formData: FormData) {
  const { supabase, user, profile } = await requireCapability("integrations.request", "/integrations");
  const { data } = await supabase.from("mcp_servers").select("*").eq("id", text(formData, "id")).maybeSingle();
  const server = data as McpServer | null;
  if (!server) return back("/integrations", "error", "That app is no longer connected.");
  if (server.status !== "approved") return back("/integrations", "error", "An approver must approve this app first.");
  // The sign-in is used by everyone, so it is done by an approver or the person who asked for the app.
  if (!can(profile, "integrations.approve") && server.requested_by !== user.id) {
    return back("/integrations", "error", "Ask an approver or the person who requested this app to sign in.");
  }
  if (!secretsAvailable()) return back("/integrations", "error", SECRETS_SETUP_MESSAGE);

  const provider = await oauthProviderFor(server);
  // A fresh sign-in replaces the old one.
  await provider.invalidateCredentials("tokens");
  // redirect() works by throwing, so it is called only after the try block.
  let next: string | null = null;
  let failure: string | null = null;
  try {
    const result = await mcpAuth(provider, {
      serverUrl: server.url,
      scope: server.oauth_scope ?? undefined,
      fetchFn: safeFetch,
    });
    if (result !== "AUTHORIZED") {
      if (!provider.authorizationUrl || provider.authorizationUrl.protocol !== "https:") {
        throw new Error("The app did not give a sign-in page.");
      }
      next = provider.authorizationUrl.toString();
    }
  } catch (error) {
    console.error("MCP sign-in could not start", error);
    failure = `${server.name}: ${message(error, "The sign-in could not start.")}`;
  }
  if (failure) back("/integrations", "error", failure);
  if (next) redirect(next);
  back("/integrations", "ok", `${server.name} is signed in.`);
}

export async function testMcpServer(formData: FormData) {
  const { supabase, user, profile } = await requireCapability("integrations.request", "/integrations");
  const { data } = await supabase.from("mcp_servers").select("*").eq("id", text(formData, "id")).maybeSingle();
  if (!data) return back("/integrations", "error", "That app is no longer connected.");
  // Approvers test a request before deciding; requesters test their own.
  if (!can(profile, "integrations.approve") && data.requested_by !== user.id) {
    return back("/integrations", "error", "You can only test apps you asked for.");
  }
  let outcome: { kind: "ok" | "error"; text: string };
  try {
    const tools = await listMcpTools(data as McpServer);
    const names = tools.map((t) => t.label.replace(`${data.name}: `, "")).slice(0, 12).join(", ");
    outcome = { kind: "ok", text: `${data.name} works. ${tools.length} tools: ${names}${tools.length > 12 ? "…" : ""}` };
  } catch (error) {
    outcome = { kind: "error", text: `${data.name}: ${message(error, "The test failed.")}` };
  }
  back("/integrations", outcome.kind, outcome.text);
}

export async function updateMcpServer(formData: FormData) {
  const { supabase, user, profile } = await requireCapability("integrations.request", "/integrations");
  const id = text(formData, "id");
  const intent = text(formData, "intent");
  const { data: row } = await supabase.from("mcp_servers").select("requested_by, status").eq("id", id).maybeSingle();
  // Requesters may withdraw or re-key their own request; switching approved apps on and off,
  // and choosing whether to trust an app's read-only labels, is for admins.
  const adminOnly = intent === "on" || intent === "off" || intent === "trust";
  const allowed = adminOnly ? can(profile, "integrations.manage") : mayEdit(profile, user.id, row);
  if (!allowed) return back("/integrations", "error", "Only an admin can change an approved app.");

  if (intent === "delete") {
    await supabase.from("mcp_servers").delete().eq("id", id);
    await Promise.all([deleteSecret(mcpKeyFor(id)), deleteSecret(mcpClientKeyFor(id)), deleteSecret(mcpOAuthKeyFor(id))]);
    void audit(supabase, { actorId: user.id, type: "mcp.removed", detail: { id } });
    revalidatePath("/integrations");
    return back("/integrations", "ok", "App removed.");
  }
  if (intent === "key") {
    const key = text(formData, "key");
    if (!key) return back("/integrations", "error", "Paste the new key first.");
    if (!secretsAvailable()) return back("/integrations", "error", SECRETS_SETUP_MESSAGE);
    await setSecret(mcpKeyFor(id), key);
    // A new key on a declined request sends it back for approval.
    if (row?.status === "declined" && !can(profile, "integrations.manage")) {
      await supabase.from("mcp_servers").update({ status: "pending", reviewed_by: null, reviewed_at: null }).eq("id", id);
    }
    void audit(supabase, { actorId: user.id, type: "mcp.key.replaced", detail: { id } });
    return back("/integrations", "ok", "Key saved. Use Test to check it.");
  }
  if (intent === "trust") {
    const trust = formData.get("trust_read_only_hints") === "on";
    const { error } = await supabase.from("mcp_servers").update({ trust_read_only_hints: trust }).eq("id", id);
    if (error) return back("/integrations", "error", error.message);
    void audit(supabase, { actorId: user.id, type: "mcp.updated", detail: { id, trust_read_only_hints: trust } });
    revalidatePath("/integrations");
    return back(
      "/integrations",
      "ok",
      trust ? "Tools this app marks as read-only now run without asking." : "Every tool from this app now asks first.",
    );
  }
  const enabled = intent === "on";
  await supabase.from("mcp_servers").update({ enabled }).eq("id", id);
  void audit(supabase, { actorId: user.id, type: "mcp.updated", detail: { id, enabled } });
  revalidatePath("/integrations");
  back("/integrations", "ok", enabled ? "App switched on." : "App switched off.");
}

// Custom APIs -------------------------------------------------------------------

export async function saveCustomApi(formData: FormData) {
  const id = text(formData, "id");
  const formPath = id ? `/integrations/apis/${id}` : "/integrations/apis/new";
  const { supabase, user, profile } = await requireCapability("integrations.request", formPath);
  const isAdmin = can(profile, "integrations.manage");
  if (id) {
    const { data: existing } = await supabase.from("custom_apis").select("requested_by, status").eq("id", id).maybeSingle();
    if (!mayEdit(profile, user.id, existing)) back(formPath, "error", "Only an admin can change an approved connection.");
  }

  const name = text(formData, "name").slice(0, 60);
  const baseUrl = text(formData, "base_url");
  const authType = text(formData, "auth_type");
  const secret = text(formData, "secret");
  if (!name) back(formPath, "error", "Give the connection a name.");
  if (!AUTH_TYPES.some((a) => a.id === authType)) back(formPath, "error", "Choose how the API signs in.");
  try {
    checkApiUrl(baseUrl);
  } catch (error) {
    return back(formPath, "error", message(error, "Check the web address."));
  }
  if (secret && !secretsAvailable()) back(formPath, "error", SECRETS_SETUP_MESSAGE);

  // An admin's connection works straight away; anyone else's is a request for an approver,
  // and changing a request sends it back for approval.
  const review: { enabled: boolean; status?: string; reviewed_by?: string | null; reviewed_at?: string | null } = isAdmin
    ? id
      ? { enabled: formData.get("enabled") === "on" }
      : { enabled: true, status: "approved", reviewed_by: user.id, reviewed_at: new Date().toISOString() }
    : { enabled: false, status: "pending", reviewed_by: null, reviewed_at: null };
  const values = {
    name,
    description: text(formData, "description").slice(0, 300) || null,
    base_url: baseUrl,
    auth_type: authType,
    auth_header: authType === "header" ? text(formData, "auth_header") || "X-API-Key" : null,
    ...review,
  };

  let apiId = id;
  if (id) {
    const { error } = await supabase.from("custom_apis").update(values).eq("id", id);
    if (error) back(formPath, "error", error.message);
  } else {
    const { data, error } = await supabase.from("custom_apis").insert(values).select("id").single();
    if (error || !data) return back(formPath, "error", error?.message ?? "Could not save the connection.");
    apiId = data.id;
  }
  if (secret) await setSecret(apiKeyFor(apiId), secret);

  void audit(supabase, { actorId: user.id, type: id ? "api.updated" : isAdmin ? "api.added" : "api.requested", detail: { name } });
  revalidatePath("/", "layout");
  const done = isAdmin
    ? id ? "Connection saved." : "Connection added. Now add what it can do."
    : "Saved and sent for approval. Add what it can do; approvers see the request on the Approvals screen.";
  back(`/integrations/apis/${apiId}`, "ok", done);
}

export async function deleteCustomApi(formData: FormData) {
  const { supabase, user, profile } = await requireCapability("integrations.request", "/integrations");
  const id = text(formData, "id");
  const { data: row } = await supabase.from("custom_apis").select("requested_by, status").eq("id", id).maybeSingle();
  if (!mayEdit(profile, user.id, row)) return back("/integrations", "error", "Only an admin can remove an approved connection.");
  await supabase.from("custom_apis").delete().eq("id", id);
  await deleteSecret(apiKeyFor(id));
  void audit(supabase, { actorId: user.id, type: "api.removed", detail: { id } });
  revalidatePath("/integrations");
  back("/integrations", "ok", "Connection removed.");
}

const slug = (value: string) =>
  value.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 20) || "action";

export async function addApiAction(formData: FormData) {
  const apiId = text(formData, "api_id");
  const formPath = `/integrations/apis/${apiId}`;
  const { supabase, user, profile } = await requireCapability("integrations.request", formPath);
  const isAdmin = can(profile, "integrations.manage");

  const { data: api } = await supabase.from("custom_apis").select("name, requested_by, status").eq("id", apiId).maybeSingle();
  if (!api) return back("/integrations", "error", "That connection no longer exists.");
  if (!mayEdit(profile, user.id, api)) back(formPath, "error", "Only an admin can change an approved connection.");

  const name = text(formData, "name").slice(0, 60);
  const description = text(formData, "description").slice(0, 500);
  const method = text(formData, "method") as (typeof METHODS)[number];
  let path = text(formData, "path") || "/";
  if (!path.startsWith("/")) path = `/${path}`;
  if (!name) back(formPath, "error", "Give the action a name.");
  if (description.length < 10) {
    back(formPath, "error", "Describe what the action does, so agents know when to use it.");
  }
  if (!METHODS.includes(method)) back(formPath, "error", "Choose the request type.");

  const params: ApiParam[] = [];
  for (let i = 0; i < PARAM_ROWS; i++) {
    const paramName = text(formData, `p_name_${i}`);
    if (!paramName) continue;
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(paramName)) {
      back(formPath, "error", `"${paramName}" is not a valid detail name. Use letters, numbers and underscores.`);
    }
    const where = text(formData, `p_in_${i}`);
    params.push({
      name: paramName,
      description: text(formData, `p_desc_${i}`).slice(0, 200),
      in: where === "path" || where === "body" ? where : "query",
      required: formData.get(`p_req_${i}`) === "on",
    });
  }
  // Every {placeholder} in the path must be a detail the agent fills in.
  for (const [, placeholder] of path.matchAll(/\{(\w+)\}/g)) {
    const param = params.find((p) => p.name === placeholder);
    if (!param) back(formPath, "error", `The path uses {${placeholder}}, so add a detail named "${placeholder}".`);
    else Object.assign(param, { in: "path", required: true });
  }

  const { error } = await supabase.from("custom_api_actions").insert({
    api_id: apiId,
    tool_name: `api_${slug(api.name)}_${slug(name)}_${randomBytes(2).toString("hex")}`,
    name,
    description,
    method,
    path,
    params,
    // Reading is safe; anything that changes data asks first. Only an admin may say otherwise.
    side_effect:
      method === "GET" ? formData.get("side_effect") === "on" : !isAdmin || formData.get("no_approval") !== "on",
  });
  if (error) back(formPath, "error", error.message);
  // Changing a declined request sends it back for approval.
  if (!isAdmin && api.status === "declined") {
    await supabase.from("custom_apis").update({ status: "pending", reviewed_by: null, reviewed_at: null }).eq("id", apiId);
  }

  revalidatePath("/integrations");
  back(formPath, "ok", `"${name}" added. Agents can now be given it.`);
}

export async function deleteApiAction(formData: FormData) {
  const apiId = text(formData, "api_id");
  const { supabase, user, profile } = await requireCapability("integrations.request", `/integrations/apis/${apiId}`);
  const { data: api } = await supabase.from("custom_apis").select("requested_by, status").eq("id", apiId).maybeSingle();
  if (!mayEdit(profile, user.id, api)) back(`/integrations/apis/${apiId}`, "error", "Only an admin can change an approved connection.");
  await supabase.from("custom_api_actions").delete().eq("id", text(formData, "id"));
  revalidatePath("/integrations");
  back(`/integrations/apis/${apiId}`, "ok", "Action removed.");
}

// Agents -------------------------------------------------------------------

export async function saveAgent(formData: FormData) {
  const { supabase } = await requireProfile();
  const id = text(formData, "id");
  const formPath = id ? `/agents/${id}/edit` : "/agents/new";

  const name = text(formData, "name").slice(0, 60);
  const instructions = text(formData, "instructions").slice(0, 8000);
  if (!name) back(formPath, "error", "Give the agent a name.");
  if (instructions.length < 10) back(formPath, "error", "Describe what the agent should do.");

  const emoji = text(formData, "emoji");
  const color = text(formData, "color");
  const known = new Set((await loadToolbox(supabase)).tools.map((t) => t.name));
  const values = {
    name,
    instructions,
    description: text(formData, "description").slice(0, 200) || null,
    emoji: AGENT_EMOJIS.includes(emoji) ? emoji : AGENT_EMOJIS[0],
    color: color in ICON_COLORS ? color : "navy",
    model_id: text(formData, "model_id") || null,
    tools: formData.getAll("tools").map(String).filter((t) => known.has(t)),
    updated_at: new Date().toISOString(),
  };

  let agentId = id;
  if (id) {
    const { data, error } = await supabase.from("agents").update(values).eq("id", id).select("id");
    if (error) back(formPath, "error", error.message);
    if (!data?.length) back(formPath, "error", "You can only edit agents you created.");
  } else {
    const { data, error } = await supabase.from("agents").insert(values).select("id").single();
    if (error || !data) return back(formPath, "error", error?.message ?? "Could not save the agent.");
    agentId = data.id;
  }

  revalidatePath("/", "layout");
  redirect(`/agents/${agentId}`);
}

export async function deleteAgent(formData: FormData) {
  const { supabase } = await requireProfile();
  await supabase.from("agents").delete().eq("id", text(formData, "id"));
  revalidatePath("/", "layout");
  redirect("/agents");
}
