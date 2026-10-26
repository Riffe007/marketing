import "server-only";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { SupabaseClient } from "@supabase/supabase-js";
import { checkApiUrl } from "@/lib/custom-apis";
import { HubOAuthProvider, safeFetch } from "@/lib/mcp-oauth";
import { getJsonSecret, getSecret } from "@/lib/secrets";
import type { ToolDef } from "@/lib/tools/types";

export type McpServer = {
  id: string;
  name: string;
  description: string | null;
  url: string;
  enabled: boolean;
  auth_type: "key" | "oauth";
  oauth_scope: string | null;
  /** Requests from people who are not admins work only once an approver approves them. */
  status: "pending" | "approved" | "declined";
  requested_by: string | null;
  review_note: string | null;
  created_at: string;
};

/** Where an MCP server's key is kept in encrypted storage. */
export const mcpKeyFor = (id: string) => `mcp:${id}`;
/** Where a client registered with the app by hand (client id and secret) is kept. */
export const mcpClientKeyFor = (id: string) => `mcp-client:${id}`;

/** The hub's public address, which sign-in servers send people back to. */
export function hubOrigin() {
  if (process.env.HUB_URL) return process.env.HUB_URL.replace(/\/+$/, "");
  const production = process.env.VERCEL_PROJECT_PRODUCTION_URL;
  return production ? `https://${production}` : "http://localhost:3000";
}

/** The sign-in for an app that uses OAuth. */
export async function oauthProviderFor(server: McpServer) {
  const client = await getJsonSecret(mcpClientKeyFor(server.id));
  return new HubOAuthProvider(
    server.id,
    hubOrigin(),
    client.client_id ? { client_id: client.client_id, ...(client.client_secret ? { client_secret: client.client_secret } : {}) } : undefined,
    server.oauth_scope ?? undefined,
  );
}

const TIMEOUT_MS = 15000;

/** Opens a session with one server, runs `task`, and always closes it. */
async function withClient<T>(server: McpServer, task: (client: Client) => Promise<T>): Promise<T> {
  const url = checkApiUrl(server.url);
  let transport: StreamableHTTPClientTransport;
  if (server.auth_type === "oauth") {
    const provider = await oauthProviderFor(server);
    if (!(await provider.signedIn())) {
      throw new Error(`${server.name} is not signed in. An admin can sign in under Integrations.`);
    }
    // Redirects could lead the hub's server to an address the URL check never saw.
    transport = new StreamableHTTPClientTransport(url, {
      authProvider: provider,
      fetch: safeFetch,
      requestInit: { redirect: "error" },
    });
  } else {
    const key = await getSecret(mcpKeyFor(server.id));
    transport = new StreamableHTTPClientTransport(url, {
      requestInit: { headers: key ? { Authorization: `Bearer ${key}` } : {}, redirect: "error" },
    });
  }
  const client = new Client({ name: "savi-marketing-hub", version: "1.0.0" });
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${server.name} did not answer in time.`)), TIMEOUT_MS);
  });
  try {
    await Promise.race([client.connect(transport), timeout]);
    return await Promise.race([task(client), timeout]);
  } finally {
    clearTimeout(timer);
    await client.close().catch(() => {});
  }
}

/** Function names the model may call: letters, digits, _ and -, at most 64 characters. */
const toolName = (server: McpServer, name: string) => {
  const prefix = `mcp_${server.name.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 16) || "app"}`;
  return `${prefix}_${name.replace(/[^a-zA-Z0-9_-]+/g, "_")}`.slice(0, 64);
};

type McpTool = Awaited<ReturnType<Client["listTools"]>>["tools"][number];

function toToolDef(server: McpServer, tool: McpTool): ToolDef {
  return {
    name: toolName(server, tool.name),
    label: `${server.name}: ${tool.annotations?.title ?? tool.title ?? tool.name}`,
    description: (tool.description ?? `${tool.name} in ${server.name}`).slice(0, 1000),
    parameters: (tool.inputSchema as Record<string, unknown>) ?? { type: "object", properties: {} },
    // Anything the server does not mark as read-only may change something in that app,
    // so it waits for the advisor's approval like every other outside action.
    sideEffect: tool.annotations?.readOnlyHint !== true,
    async execute(args) {
      const result = await withClient(server, (client) => client.callTool({ name: tool.name, arguments: args }));
      const parts = Array.isArray(result.content) ? result.content : [];
      const text = parts
        .map((part) => (part.type === "text" ? part.text : part.type === "resource_link" ? part.uri : `[${part.type}]`))
        .join("\n");
      if (result.isError) throw new Error(text || `${server.name} reported an error.`);
      return text || result.structuredContent || "Done.";
    },
  };
}

export async function loadMcpServers(supabase: SupabaseClient): Promise<McpServer[]> {
  const { data } = await supabase.from("mcp_servers").select("*").order("created_at");
  return (data ?? []) as McpServer[];
}

/** The tools one server offers right now. Throws when it cannot be reached. */
export async function listMcpTools(server: McpServer): Promise<ToolDef[]> {
  const { tools } = await withClient(server, (client) => client.listTools());
  return tools.map((tool) => toToolDef(server, tool));
}

/** Tools from every enabled server; a server that cannot be reached is reported as not ready. */
export async function loadMcpTools(servers: McpServer[]) {
  return Promise.all(
    servers.map(async (server) => {
      if (!server.enabled || server.status !== "approved") return { server, tools: [] as ToolDef[], ready: false };
      try {
        return { server, tools: await listMcpTools(server), ready: true };
      } catch (error) {
        console.error(`MCP server ${server.name} could not be reached`, error);
        return { server, tools: [] as ToolDef[], ready: false };
      }
    }),
  );
}
