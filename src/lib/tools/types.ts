import type { SupabaseClient } from "@supabase/supabase-js";

export type ToolContext = {
  /** Supabase client acting as the signed-in advisor (row-level security applies). */
  supabase: SupabaseClient;
  userId: string;
  /** Saved settings of the integration this tool belongs to; empty for built-in tools. */
  config: Record<string, string>;
};

export type PreviewField = { label: string; value: string };

export type ToolDef = {
  /** Unique name the model calls, e.g. "salesforce_query". */
  name: string;
  /** Short label shown to people in the agent builder and run log. */
  label: string;
  /** Tells the model what the tool does and when to use it. */
  description: string;
  /** JSON Schema for the arguments. */
  parameters: Record<string, unknown>;
  /** True when the tool changes something outside the hub (sends, posts, creates records). */
  sideEffect?: boolean;
  /**
   * True when the tool publishes as SAVI straight away (an email to people, a post through
   * the publishing automation). Only approvers are offered these; see `toolAllowed` in policy.
   */
  publishes?: boolean;
  /**
   * For sideEffect tools: what the advisor is shown before approving, in plain
   * terms. Receives the integration settings so it can name the sender or
   * destination; never return a credential. Defaults to listing the arguments.
   */
  preview?: (args: Record<string, unknown>, config: Record<string, string>) => PreviewField[];
  execute: (args: Record<string, unknown>, ctx: ToolContext) => Promise<unknown>;
};
