import type { SupabaseClient } from "@supabase/supabase-js";
import { apiKeyFor, loadCustomApis, toolFromAction, type CustomApi } from "@/lib/custom-apis";
import { INTEGRATIONS } from "@/lib/integrations";
import { videoReady } from "@/lib/videos";
import { loadMcpServers, loadMcpTools, mcpKeyFor } from "@/lib/mcp";
import { BUILTIN_TOOLS } from "./builtin";
import type { ToolDef } from "./types";

/** groupId is null for built-in tools, an integration id, "api:<id>" for a custom API, or "mcp:<id>" for an MCP app. */
export type RegisteredTool = ToolDef & { groupId: string | null };

/** A set of tools that come from one place, and whether it is connected and usable. */
export type ToolGroup = { id: string | null; name: string; ready: boolean };

export type Toolbox = { tools: RegisteredTool[]; groups: ToolGroup[]; apis: CustomApi[] };

/**
 * Everything an agent could be given right now: built-in tools, each
 * integration's tools, the actions of every API connected from the screen,
 * and the tools of every app connected over MCP.
 */
export async function loadToolbox(supabase: SupabaseClient): Promise<Toolbox> {
  const [{ data: connected }, apis, mcp, video] = await Promise.all([
    supabase.rpc("connected_integrations"),
    loadCustomApis(supabase),
    loadMcpServers(supabase).then(loadMcpTools),
    videoReady(supabase),
  ]);
  const connectedIds = (connected as string[] | null) ?? [];

  const groups: ToolGroup[] = [
    { id: null, name: "Built in", ready: true },
    ...INTEGRATIONS.map((i) => ({ id: i.id, name: i.name, ready: connectedIds.includes(i.id) })),
    ...apis.map((api) => ({ id: apiKeyFor(api.id), name: api.name, ready: api.enabled && api.status === "approved" })),
    ...mcp.map(({ server, ready }) => ({ id: mcpKeyFor(server.id), name: server.name, ready })),
  ];

  const tools: RegisteredTool[] = [
    ...BUILTIN_TOOLS.filter((tool) => video || tool.name !== "create_video").map((tool) => ({ ...tool, groupId: null })),
    ...INTEGRATIONS.flatMap((i) => i.tools.map((tool) => ({ ...tool, groupId: i.id }))),
    ...apis.flatMap((api) =>
      api.custom_api_actions.map((action) => ({
        ...toolFromAction(api, action),
        groupId: apiKeyFor(api.id),
      })),
    ),
    ...mcp.flatMap(({ server, tools }) => tools.map((tool) => ({ ...tool, groupId: mcpKeyFor(server.id) }))),
  ];

  return { tools, groups, apis };
}

/** Every tool that can run right now, for the chat, which may use whatever is connected. */
export function allUsableTools(toolbox: Toolbox): RegisteredTool[] {
  return usableTools(toolbox, toolbox.tools.map((tool) => tool.name));
}

/** The subset of `names` that can run right now (its group is connected). */
export function usableTools(toolbox: Toolbox, names: string[]): RegisteredTool[] {
  const ready = new Set(toolbox.groups.filter((g) => g.ready).map((g) => g.id));
  return toolbox.tools.filter((tool) => names.includes(tool.name) && ready.has(tool.groupId));
}
