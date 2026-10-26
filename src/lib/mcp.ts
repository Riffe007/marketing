import "server-only";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { SupabaseClient } from "@supabase/supabase-js";
import { checkApiUrl } from "@/lib/custom-apis";
import { getSecret } from "@/lib/secrets";
import type { ToolDef } from "@/lib/tools/types";

export type McpServer = {
  id: string;
  name: string;
  description: string | null;
  url: string;
  enabled: boolean;
  created_at: string;
};

/** Where an MCP server's key is kept in encrypted storage. */
export const mcpKeyFor = (id: string) => `mcp:${id}`;

const TIMEOUT_MS = 15000;

/** Opens a session with one server, runs `task`, and always closes it. */
async function withClient<T>(server: McpServer, task: (client: Client) => Promise<T>): Promise<T> {
  const url = checkApiUrl(server.url);
  const key = await getSecret(mcpKeyFor(server.id));
  const transport = new StreamableHTTPClientTransport(url, {
    // Redirects could lead the hub's server to an address the URL check never saw.
    requestInit: { headers: key ? { Authorization: `Bearer ${key}` } : {}, redirect: "error" },
  });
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
      if (!server.enabled) return { server, tools: [] as ToolDef[], ready: false };
      try {
        return { server, tools: await listMcpTools(server), ready: true };
      } catch (error) {
        console.error(`MCP server ${server.name} could not be reached`, error);
        return { server, tools: [] as ToolDef[], ready: false };
      }
    }),
  );
}
