import type { SupabaseClient } from "@supabase/supabase-js";
import type { ToolDef } from "@/lib/tools/types";

/** APIs an admin connects from the Integrations screen, with no code. */

export type ApiParam = {
  name: string;
  description: string;
  /** Where the value goes: in the URL path, the query string, or the JSON body. */
  in: "path" | "query" | "body";
  required: boolean;
};

export type CustomAction = {
  id: string;
  api_id: string;
  tool_name: string;
  name: string;
  description: string;
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  path: string;
  params: ApiParam[];
  side_effect: boolean;
};

export type CustomApi = {
  id: string;
  name: string;
  description: string | null;
  base_url: string;
  auth_type: "none" | "bearer" | "header" | "basic";
  auth_header: string | null;
  enabled: boolean;
  /** Requests from people who are not admins work only once an approver approves them. */
  status: "pending" | "approved" | "declined";
  requested_by: string | null;
  review_note: string | null;
  custom_api_actions: CustomAction[];
};

export const AUTH_TYPES = [
  { id: "none", label: "No sign-in needed" },
  { id: "bearer", label: "API key or token (Bearer)" },
  { id: "header", label: "API key in a named header" },
  { id: "basic", label: "Username and password" },
] as const;

export const METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE"] as const;
export const PARAM_ROWS = 6;

/** Group id used for a custom API's tools, and the name of its saved credential. */
export const apiKeyFor = (apiId: string) => `api:${apiId}`;

const PRIVATE_HOST = /^(localhost|127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|0\.|\[?::1\]?$)/;

/** Accepts only public https addresses, so a connection cannot be pointed at internal systems. */
export function checkApiUrl(value: string): URL {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error("That is not a valid web address.");
  }
  if (url.protocol !== "https:") throw new Error("The address must start with https://");
  if (PRIVATE_HOST.test(url.hostname) && process.env.ALLOW_PRIVATE_API_HOSTS !== "1") {
    throw new Error("The address must be a public one, not a local or internal address.");
  }
  return url;
}

export async function loadCustomApis(supabase: SupabaseClient): Promise<CustomApi[]> {
  const { data } = await supabase
    .from("custom_apis")
    .select("*, custom_api_actions(*)")
    .order("created_at");
  return (data ?? []) as CustomApi[];
}

function authHeaders(config: Record<string, string>): Record<string, string> {
  const secret = config.secret ?? "";
  if (config.auth_type === "bearer") return { Authorization: `Bearer ${secret}` };
  if (config.auth_type === "header") return { [config.auth_header || "X-API-Key"]: secret };
  if (config.auth_type === "basic") {
    return { Authorization: `Basic ${Buffer.from(secret).toString("base64")}` };
  }
  return {};
}

/** Turns one saved action into a tool an agent can call. */
export function toolFromAction(api: CustomApi, action: CustomAction): ToolDef {
  return {
    name: action.tool_name,
    label: `${api.name}: ${action.name}`,
    description: `${action.description} (Part of the "${api.name}" connection${api.description ? `: ${api.description}` : ""}.)`,
    sideEffect: action.side_effect,
    parameters: {
      type: "object",
      properties: Object.fromEntries(
        action.params.map((p) => [p.name, { type: "string", description: p.description }]),
      ),
      required: action.params.filter((p) => p.required).map((p) => p.name),
    },
    preview: (args) => [
      { label: "Goes to", value: `${api.name} (${action.name})` },
      ...action.params
        .filter((p) => args[p.name] !== undefined && args[p.name] !== "")
        .map((p) => ({ label: p.description || p.name, value: String(args[p.name]) })),
    ],
    async execute(args, ctx) {
      const base = checkApiUrl(ctx.config.base_url);
      const value = (name: string) => (args[name] === undefined ? "" : String(args[name]));

      for (const p of action.params) {
        if (p.required && !value(p.name)) throw new Error(`"${p.name}" is required.`);
      }

      const path = action.path.replace(/\{(\w+)\}/g, (_, name) => encodeURIComponent(value(name)));
      const url = new URL(base.pathname.replace(/\/$/, "") + path, base.origin);
      const body: Record<string, string> = {};
      for (const p of action.params) {
        if (!value(p.name)) continue;
        if (p.in === "query") url.searchParams.set(p.name, value(p.name));
        if (p.in === "body") body[p.name] = value(p.name);
      }

      const sendBody = action.method !== "GET" && Object.keys(body).length > 0;
      const res = await fetch(url, {
        method: action.method,
        headers: {
          Accept: "application/json",
          ...(sendBody ? { "Content-Type": "application/json" } : {}),
          ...authHeaders(ctx.config),
        },
        body: sendBody ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(20_000),
      });
      const text = (await res.text()).slice(0, 6000);
      if (!res.ok) throw new Error(`${api.name} answered with an error (${res.status}): ${text.slice(0, 300)}`);
      return text || "Done (no content returned).";
    },
  };
}
