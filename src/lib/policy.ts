/**
 * The one place that decides who may do what, what needs sign-off, what text
 * may go to a model, and what gets recorded (activity and AI usage). Pages, actions and the agent
 * runner ask this module instead of checking roles or tool flags themselves,
 * so later rules (a manager role, manager approval by cost or content,
 * personal-data checks, an audit table) are added here without touching callers.
 *
 * Row-level security in the database remains the real enforcement for data
 * access; this module keeps the app's behaviour in step with it.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import type { ToolDef } from "@/lib/tools/types";

// Roles ----------------------------------------------------------------------

/**
 * Lowest to highest. Managers approve content and see the team's work; the
 * board has the same oversight and approval under its own name; admins also
 * manage people, models, integrations and automations.
 */
export const ROLES = ["advisor", "manager", "board", "admin"] as const;
export type Role = (typeof ROLES)[number];

/** How each role is shown on screen. */
export const ROLE_LABELS: Record<Role, string> = {
  advisor: "Advisor",
  manager: "Manager",
  board: "Board of Directors",
  admin: "Admin",
};

type Actor = { id: string; role: Role };

export function hasRole(actor: Actor, minimum: Role) {
  return ROLES.indexOf(actor.role) >= ROLES.indexOf(minimum);
}

// Capabilities ---------------------------------------------------------------

/** Everything the app gates. Add a capability here, then its rule in `can`. */
export type Capability =
  | "models.manage"
  | "integrations.manage"
  | "integrations.request"
  | "integrations.approve"
  | "knowledge.manage"
  | "content.viewAll"
  | "content.approve"
  | "benchmarks.edit"
  | "activity.view"
  | "automations.manage"
  | "users.manage"
  | "agent.edit"
  | "campaigns.edit";

/** `resource` is the thing being acted on, when the answer depends on its owner. */
export function can(actor: Actor, capability: Capability, resource?: { ownerId?: string | null }) {
  switch (capability) {
    case "models.manage":
    case "integrations.manage":
    case "knowledge.manage":
    case "users.manage":
    case "activity.view":
    // Automations run unattended and spend on AI, so setting them up is limited to admins for now.
    case "automations.manage":
      return hasRole(actor, "admin");
    case "content.viewAll":
    case "content.approve":
    // Connection requests are approved by the same people as content (can_approve() in the database).
    case "integrations.approve":
      // Mirrors can_approve() in the database, which is what actually enforces it.
      // (The database also stops people approving their own work once a second approver exists.)
      return hasRole(actor, "manager");
    case "integrations.request":
      // Anyone can ask for an app or API to be connected; it does nothing until approved.
      return hasRole(actor, "advisor");
    case "benchmarks.edit":
      // Industry averages move over time, so the whole team keeps them current. Changes are recorded.
      return hasRole(actor, "advisor");
    case "agent.edit":
      return resource?.ownerId === actor.id || hasRole(actor, "admin");
    case "campaigns.edit":
      // Mirrors the "campaigns: owner or admin update/delete" policies. Managers and the
      // board can still add their own pieces to someone else's campaign, but not change it.
      return resource?.ownerId === actor.id || hasRole(actor, "admin");
  }
}

// Approvals ------------------------------------------------------------------

/** Who must sign off, in order. "self" is the person who asked for the action. */
export type ApprovalStep = { by: "self" | Role; reason: string };

export type ProposedAction = {
  actor: Actor;
  tool: Pick<ToolDef, "name" | "label" | "sideEffect">;
  args: Record<string, unknown>;
};

/**
 * The sign-offs an agent's action needs before it runs; empty means it runs
 * straight away. Today anything that acts outside the hub needs the advisor's
 * own approval. Manager approval by cost (recipient count, spend) or content
 * (benefit claims, named people, sensitive topics) will add `{ by: "manager" }`
 * steps here; the runner only handles the "self" step so far.
 */
export function approvalsRequired(action: ProposedAction): ApprovalStep[] {
  if (!action.tool.sideEffect) return [];
  return [{ by: "self", reason: "This sends, posts or creates something outside the hub." }];
}

// Text sent to a model ---------------------------------------------------------

export type TextReview = { blocked: string | null; warnings: string[] };

/**
 * Reviews text an advisor is about to send to a model provider. Passes
 * everything for now; personal-data checks (SSNs, claim numbers, medical
 * details) will block or warn from here.
 */
export function reviewOutgoingText(text: string, actor: Actor): TextReview {
  void text;
  void actor;
  return { blocked: null, warnings: [] };
}

// Audit ------------------------------------------------------------------------

export type AuditEvent = {
  actorId: string;
  /** e.g. "draft.generated", "agent.action.proposed", "agent.action.approved". */
  type: string;
  agentId?: string;
  tool?: string;
  /** What was shown, decided or sent. Never include credentials. */
  detail?: unknown;
  ok?: boolean;
};

/**
 * Records something worth being able to look up later, in the audit_log table
 * (append-only; admins read it on the Activity screen). Must never throw: a
 * logging failure should not undo the action it describes. If the row cannot
 * be written, the event still goes to the server log.
 */
export async function audit(supabase: SupabaseClient, event: AuditEvent) {
  try {
    const { error } = await supabase.from("audit_log").insert({
      actor_id: event.actorId,
      type: event.type,
      agent_id: event.agentId ?? null,
      detail: { ...(event.tool ? { tool: event.tool } : {}), ...(asObject(event.detail) ?? {}) },
      ok: event.ok ?? null,
    });
    if (error) throw new Error(error.message);
  } catch (error) {
    console.error("[audit] could not be stored", error);
    console.info("[audit]", JSON.stringify({ at: new Date().toISOString(), ...event }));
  }
}

function asObject(detail: unknown): Record<string, unknown> | null {
  if (detail === undefined || detail === null) return null;
  return typeof detail === "object" && !Array.isArray(detail) ? (detail as Record<string, unknown>) : { value: detail };
}

// AI usage -----------------------------------------------------------------------

export type UsageEvent = {
  userId: string;
  /** draft, chat, agent, campaign-plan, website, insights, image, video */
  feature: string;
  model: string;
  inputChars?: number;
  outputChars?: number;
  /** Exact counts, when the provider reports them. */
  inputTokens?: number;
  outputTokens?: number;
  /** Images made, or seconds of video. */
  units?: number;
};

/** Records one call to a model. Like audit, it never throws. */
export async function recordUsage(supabase: SupabaseClient, usage: UsageEvent) {
  try {
    await supabase.from("ai_usage").insert({
      user_id: usage.userId,
      feature: usage.feature,
      model: usage.model,
      input_chars: Math.round(usage.inputChars ?? 0),
      output_chars: Math.round(usage.outputChars ?? 0),
      input_tokens: usage.inputTokens ?? null,
      output_tokens: usage.outputTokens ?? null,
      units: usage.units ?? null,
    });
  } catch (error) {
    console.error("[usage] could not be stored", error);
  }
}

/** Total characters in a set of chat messages, for usage records. */
export const charsIn = (messages: { content?: unknown }[]) =>
  messages.reduce((sum, m) => sum + (typeof m.content === "string" ? m.content.length : 0), 0);
