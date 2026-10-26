"use server";

import { randomBytes } from "node:crypto";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { AGENT_EMOJIS, ICON_COLORS } from "@/lib/apps";
import { requireProfile } from "@/lib/auth";
import {
  AUTH_TYPES,
  METHODS,
  PARAM_ROWS,
  apiKeyFor,
  checkApiUrl,
  type ApiParam,
} from "@/lib/custom-apis";
import { getIntegration } from "@/lib/integrations";
import { auth as mcpAuth } from "@modelcontextprotocol/sdk/client/auth.js";
import { listMcpTools, mcpClientKeyFor, mcpKeyFor, oauthProviderFor, type McpServer } from "@/lib/mcp";
import { mcpOAuthKeyFor, safeFetch } from "@/lib/mcp-oauth";
import {
  MODEL_KINDS,
  PROVIDER_PRESETS,
  clientFor,
  providerKey,
  providerSecret,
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

export async function addProvider(formData: FormData) {
  const { supabase, user } = await requireCapability("models.manage", "/models");
  const preset = PROVIDER_PRESETS.find((p) => p.id === text(formData, "preset")) ?? PROVIDER_PRESETS[0];
  const name = text(formData, "name") || preset.name;
  const baseUrl = text(formData, "base_url");
  const apiKey = text(formData, "api_key");
  const modelId = text(formData, "model_id");

  const urlProblem = checkBaseUrl(baseUrl);
  if (urlProblem) back("/models", "error", urlProblem);
  if (preset.id === "custom" && !baseUrl) back("/models", "error", "Enter the provider's base URL.");
  if (apiKey && !secretsAvailable()) back("/models", "error", SECRETS_SETUP_MESSAGE);

  const { data: provider, error } = await supabase
    .from("llm_providers")
    .insert({ name, preset: preset.id, base_url: baseUrl || null, key_env: preset.keyEnv || null })
    .select("id")
    .single();
  if (error || !provider) return back("/models", "error", error?.message ?? "Could not add the provider.");

  if (apiKey) await setSecret(providerSecret(provider.id), apiKey);
  if (modelId) {
    await supabase.from("llm_models").insert({
      provider_id: provider.id,
      model_id: modelId,
      label: text(formData, "label") || `${modelId} (${name})`,
    });
  }

  void audit(supabase, { actorId: user.id, type: "provider.added", detail: { name, keySaved: Boolean(apiKey) } });
  revalidatePath("/models");
  back("/models", "ok", `${name} added.`);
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
    revalidatePath("/models");
    return back("/models", "ok", `Key saved for ${provider.name}.`);
  }

  if (intent === "test") {
    // A key typed into the box is tested as-is, so it can be checked before saving.
    const apiKey = text(formData, "api_key") || (await providerKey(provider));
    if (!apiKey) return back("/models", "error", `${provider.name} has no API key yet.`);
    let outcome: { kind: "ok" | "error"; text: string };
    try {
      await clientFor(provider, apiKey).models.list();
      outcome = { kind: "ok", text: `${provider.name} is connected and the key works.` };
    } catch (error) {
      outcome = { kind: "error", text: `${provider.name} did not accept the key: ${message(error, "unknown error")}` };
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

  revalidatePath("/models");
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

/** Reads the form, keeping saved values for secret fields left blank. */
async function mergedConfig(formData: FormData) {
  const session = await requireCapability("integrations.manage", "/integrations");
  const integration = getIntegration(text(formData, "id"));
  if (!integration) return back("/integrations", "error", "Unknown integration.");

  const saved = await getJsonSecret(integrationSecret(integration.id));
  const plain: Record<string, string> = {};
  const secret: Record<string, string> = {};
  for (const field of integration.fields) {
    const value = text(formData, field.key) || (field.secret ? (saved[field.key] ?? "") : "");
    if (!value && !field.optional) {
      return back("/integrations", "error", `${integration.name}: "${field.label}" is required.`);
    }
    if (value) (field.secret ? secret : plain)[field.key] = value;
  }

  const problem = integration.validate?.({ ...plain, ...secret });
  if (problem) return back("/integrations", "error", `${integration.name}: ${problem}`);

  return { ...session, integration, plain, secret };
}

export async function saveIntegration(formData: FormData) {
  const { supabase, user, integration, plain, secret } = await mergedConfig(formData);
  try {
    await setSecret(integrationSecret(integration.id), JSON.stringify(secret));
  } catch (error) {
    return back("/integrations", "error", message(error, "Could not save the credentials."));
  }
  const { error } = await supabase.from("integration_connections").upsert({
    id: integration.id,
    config: plain,
    enabled: true,
    updated_at: new Date().toISOString(),
  });
  if (error) back("/integrations", "error", error.message);

  void audit(supabase, { actorId: user.id, type: "integration.connected", detail: { id: integration.id } });
  revalidatePath("/integrations");
  back("/integrations", "ok", `${integration.name} connected.`);
}

export async function testIntegration(formData: FormData) {
  const { integration, plain, secret } = await mergedConfig(formData);
  if (!integration.test) return back("/integrations", "ok", "Nothing to test for this integration.");

  let outcome: { kind: "ok" | "error"; text: string };
  try {
    outcome = { kind: "ok", text: `${integration.name}: ${await integration.test({ ...plain, ...secret })}` };
  } catch (error) {
    outcome = { kind: "error", text: `${integration.name}: ${message(error, "The test failed.")}` };
  }
  back("/integrations", outcome.kind, outcome.text);
}

export async function disconnectIntegration(formData: FormData) {
  const { supabase, user } = await requireCapability("integrations.manage", "/integrations");
  const id = text(formData, "id");
  await supabase.from("integration_connections").delete().eq("id", id);
  await deleteSecret(integrationSecret(id));
  void audit(supabase, { actorId: user.id, type: "integration.disconnected", detail: { id } });
  revalidatePath("/integrations");
  back("/integrations", "ok", "Disconnected.");
}

// Apps connected over MCP ----------------------------------------------------------

export async function addMcpServer(formData: FormData) {
  const { supabase, user } = await requireCapability("integrations.manage", "/integrations");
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
  if ((key || authType === "oauth") && !secretsAvailable()) back("/integrations", "error", SECRETS_SETUP_MESSAGE);

  const { data, error } = await supabase
    .from("mcp_servers")
    .insert({
      name,
      url,
      description: text(formData, "description").slice(0, 300) || null,
      auth_type: authType,
      oauth_scope: authType === "oauth" ? text(formData, "scope").slice(0, 1000) || null : null,
    })
    .select("*")
    .single();
  if (error || !data) return back("/integrations", "error", error?.message ?? "Could not add the app.");
  if (authType === "key" && key) await setSecret(mcpKeyFor(data.id), key);
  if (authType === "oauth" && clientId) {
    await setSecret(mcpClientKeyFor(data.id), JSON.stringify({ client_id: clientId, client_secret: clientSecret }));
  }
  void audit(supabase, { actorId: user.id, type: "mcp.added", detail: { name, url, authType } });
  revalidatePath("/integrations");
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
  const { supabase } = await requireCapability("integrations.manage", "/integrations");
  const { data } = await supabase.from("mcp_servers").select("*").eq("id", text(formData, "id")).maybeSingle();
  const server = data as McpServer | null;
  if (!server) return back("/integrations", "error", "That app is no longer connected.");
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
  const { supabase } = await requireCapability("integrations.manage", "/integrations");
  const { data } = await supabase.from("mcp_servers").select("*").eq("id", text(formData, "id")).maybeSingle();
  if (!data) return back("/integrations", "error", "That app is no longer connected.");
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
  const { supabase, user } = await requireCapability("integrations.manage", "/integrations");
  const id = text(formData, "id");
  const intent = text(formData, "intent");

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
    void audit(supabase, { actorId: user.id, type: "mcp.key.replaced", detail: { id } });
    return back("/integrations", "ok", "Key saved. Use Test to check it.");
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
  const { supabase, user } = await requireCapability("integrations.manage", formPath);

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

  const values = {
    name,
    description: text(formData, "description").slice(0, 300) || null,
    base_url: baseUrl,
    auth_type: authType,
    auth_header: authType === "header" ? text(formData, "auth_header") || "X-API-Key" : null,
    enabled: id ? formData.get("enabled") === "on" : true,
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

  void audit(supabase, { actorId: user.id, type: id ? "api.updated" : "api.added", detail: { name } });
  revalidatePath("/integrations");
  back(`/integrations/apis/${apiId}`, "ok", id ? "Connection saved." : "Connection added. Now add what it can do.");
}

export async function deleteCustomApi(formData: FormData) {
  const { supabase, user } = await requireCapability("integrations.manage", "/integrations");
  const id = text(formData, "id");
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
  const { supabase } = await requireCapability("integrations.manage", formPath);

  const { data: api } = await supabase.from("custom_apis").select("name").eq("id", apiId).maybeSingle();
  if (!api) return back("/integrations", "error", "That connection no longer exists.");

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
    // Reading is safe; anything that changes data asks first unless the admin says otherwise.
    side_effect: method === "GET" ? formData.get("side_effect") === "on" : formData.get("no_approval") !== "on",
  });
  if (error) back(formPath, "error", error.message);

  revalidatePath("/integrations");
  back(formPath, "ok", `"${name}" added. Agents can now be given it.`);
}

export async function deleteApiAction(formData: FormData) {
  const apiId = text(formData, "api_id");
  const { supabase } = await requireCapability("integrations.manage", `/integrations/apis/${apiId}`);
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
