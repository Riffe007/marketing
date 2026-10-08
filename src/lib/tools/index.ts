import type { SupabaseClient } from "@supabase/supabase-js";
import { apiKeyFor, loadCustomApis, toolFromAction, type CustomApi } from "@/lib/custom-apis";
import { INTEGRATIONS } from "@/lib/integrations";
import { BUILTIN_TOOLS } from "./builtin";
import type { ToolDef } from "./types";

/** groupId is null for built-in tools, an integration id, or "api:<id>" for a custom API. */
export type RegisteredTool = ToolDef & { groupId: string | null };

/** A set of tools that come from one place, and whether it is connected and usable. */
export type ToolGroup = { id: string | null; name: string; ready: boolean };

export type Toolbox = { tools: RegisteredTool[]; groups: ToolGroup[]; apis: CustomApi[] };

/**
 * Everything an agent could be given right now: built-in tools, each
 * integration's tools, and the actions of every API connected from the screen.
 */
export async function loadToolbox(supabase: SupabaseClient): Promise<Toolbox> {
  const [{ data: connected }, apis] = await Promise.all([
    supabase.rpc("connected_integrations"),
    loadCustomApis(supabase),
  ]);
  const connectedIds = (connected as string[] | null) ?? [];

  const groups: ToolGroup[] = [
    { id: null, name: "Built in", ready: true },
    ...INTEGRATIONS.map((i) => ({ id: i.id, name: i.name, ready: connectedIds.includes(i.id) })),
    ...apis.map((api) => ({ id: apiKeyFor(api.id), name: api.name, ready: api.enabled })),
  ];

  const tools: RegisteredTool[] = [
    ...BUILTIN_TOOLS.map((tool) => ({ ...tool, groupId: null })),
    ...INTEGRATIONS.flatMap((i) => i.tools.map((tool) => ({ ...tool, groupId: i.id }))),
    ...apis.flatMap((api) =>
      api.custom_api_actions.map((action) => ({
        ...toolFromAction(api, action),
        groupId: apiKeyFor(api.id),
      })),
    ),
  ];

  return { tools, groups, apis };
}

/** The subset of `names` that can run right now (its group is connected). */
export function usableTools(toolbox: Toolbox, names: string[]): RegisteredTool[] {
  const ready = new Set(toolbox.groups.filter((g) => g.ready).map((g) => g.id));
  return toolbox.tools.filter((tool) => names.includes(tool.name) && ready.has(tool.groupId));
}
