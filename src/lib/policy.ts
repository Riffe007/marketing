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
import { getSettings } from "@/lib/settings";
import { after } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createAdminClient } from "@/lib/supabase/admin";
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
  | "lists.manage"
  | "benchmarks.edit"
  | "activity.view"
  | "automations.manage"
  | "users.manage"
  | "settings.manage"
  | "agent.edit"
  | "campaigns.edit"
  | "tools.publish";

/** `resource` is the thing being acted on, when the answer depends on its owner. */
export function can(actor: Actor, capability: Capability, resource?: { ownerId?: string | null }) {
  switch (capability) {
    case "models.manage":
    case "integrations.manage":
    case "knowledge.manage":
    case "users.manage":
    case "settings.manage":
    case "activity.view":
    // Automations run unattended and spend on AI, so setting them up is limited to admins for now.
    case "automations.manage":
      return hasRole(actor, "admin");
    case "content.viewAll":
    case "content.approve":
    // Who is on a mailing list is personal data, so only approvers see it.
    case "lists.manage":
    // Connection requests are approved by the same people as content (can_approve() in the database).
    case "integrations.approve":
      // Mirrors can_approve() in the database, which is what actually enforces it.
      // (The database also stops people approving their own work once a second approver exists.)
      return hasRole(actor, "manager");
    case "tools.publish":
      // Tools that send or post as SAVI straight away (an email to a list, a post through the
      // publishing automation) would skip the approval gate, so only approvers may use them.
      // Everyone else saves a draft and sends it for approval.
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
  tool: Pick<ToolDef, "name" | "label" | "sideEffect" | "publishes">;
  args: Record<string, unknown>;
};

/** Whether this person may be offered a tool at all, in the chat or an agent. */
export function toolAllowed(actor: Actor, tool: Pick<ToolDef, "publishes">) {
  return !tool.publishes || can(actor, "tools.publish");
}

/**
 * The sign-offs an agent's action needs before it runs; empty means it runs
 * straight away. Today anything that acts outside the hub needs the advisor's
 * own approval. Manager approval by cost (recipient count, spend) or content
 * (benefit claims, named people, sensitive topics) will add `{ by: "manager" }`
 * steps here; the runner only handles the "self" step so far.
 */
export function approvalsRequired(action: ProposedAction): ApprovalStep[] {
  // Publishing tools are never offered to people who cannot approve (toolAllowed), and this
  // refuses them again in case one is called anyway, e.g. from a run held before a role change.
  if (action.tool.publishes && !can(action.actor, "tools.publish")) {
    return [{ by: "manager", reason: "This publishes as SAVI, so it needs an approver." }];
  }
  if (!action.tool.sideEffect) return [];
  return [{ by: "self", reason: "This sends, posts or creates something outside the hub." }];
}

// Text sent to a model ---------------------------------------------------------

export type TextReview = { blocked: string | null; warnings: string[] };

/**
 * Personal details that must never be sent to a model provider. SAVI's records can hold
 * Veterans' benefits and health details; marketing never needs them. Each rule names what it
 * found, never the value.
 */
const BLOCKED_DETAILS: { what: string; pattern: RegExp }[] = [
  // 123-45-6789, 123 45 6789, or nine digits right after "SSN" / "social security".
  { what: "a Social Security number", pattern: /\b(?!000|666|9\d\d)\d{3}[- ](?!00)\d{2}[- ](?!0000)\d{4}\b/ },
  { what: "a Social Security number", pattern: /\b(?:ssn|social\s+security(?:\s+(?:number|no\.?|#))?)\s*[:#]?\s*\d{9}\b/i },
  // VA claim / C-file / file numbers: 8 or 9 digits named as such, or "C" followed by 8 digits.
  {
    what: "a VA claim or file number",
    pattern: /\b(?:c[- ]?file|va\s+file|claim|file)\s*(?:number|no\.?|#)?\s*[:#]?\s*c?\d{8,9}\b/i,
  },
  { what: "a VA claim or file number", pattern: /\bC\d{8}\b/ },
  // A date of birth given as such.
  {
    what: "a date of birth",
    pattern: /\b(?:dob|d\.o\.b\.?|date\s+of\s+birth|born\s+on)\s*[:\-]?\s*(?:\d{1,2}[/\-.]\d{1,2}[/\-.]\d{2,4}|\d{4}-\d{2}-\d{2}|[a-z]{3,9}\.?\s+\d{1,2},?\s+\d{4})/i,
  },
  // Military service / DoD ID numbers named as such.
  { what: "a service or DoD ID number", pattern: /\b(?:dod\s*id|edipi|service\s+number)\s*(?:number|no\.?|#)?\s*[:#]?\s*\d{9,10}\b/i },
];

/** Health details about a person are a warning, since awareness campaigns name conditions too. */
const HEALTH_TERMS = /\b(?:diagnos(?:is|ed)|disability\s+rating|rated\s+at\s+\d{1,3}\s*%|\d{1,3}\s*%\s+(?:disabled|rating)|medical\s+records?|prescri(?:bed|ption))\b/i;
const CONTACT_DETAILS = /[\w.+-]+@[\w-]+\.[\w.]+|\(?\b\d{3}\)?[-. ]\d{3}[-. ]\d{4}\b/;

/**
 * Reviews text a person is about to send to a model provider. Identifying numbers are
 * blocked; a person's health details alongside their contact details are a warning.
 */
export function reviewOutgoingText(text: string, actor: Actor): TextReview {
  void actor;
  const found = BLOCKED_DETAILS.find((rule) => rule.pattern.test(text));
  if (found) {
    return {
      blocked: `This looks like it contains ${found.what}. Personal details like that must not be sent to the AI. Remove it and try again.`,
      warnings: [],
    };
  }
  const warnings: string[] = [];
  if (HEALTH_TERMS.test(text) && CONTACT_DETAILS.test(text)) {
    warnings.push("This may include someone's health details along with their contact details.");
  }
  return { blocked: null, warnings };
}

// AI limits --------------------------------------------------------------------


/**
 * Whether this person may make another AI request today: a cap per person over the last
 * 24 hours, so a lost password or a runaway script cannot run up the AI bill. Images and
 * videos have a lower cap of their own. Admins change both under Settings (0 turns a limit
 * off). Returns the reason when the answer is no.
 */
export async function aiAllowance(actor: Actor, kind: "text" | "media" = "text"): Promise<string | null> {
  const settings = await getSettings();
  const limit = kind === "media" ? settings.aiDailyMediaLimit : settings.aiDailyRequestLimit;
  if (!limit || !Number.isFinite(limit)) return null;
  const db = createAdminClient();
  if (!db) return null;
  let query = db
    .from("ai_usage")
    .select("id", { count: "exact", head: true })
    .eq("user_id", actor.id)
    .gte("at", new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString());
  if (kind === "media") query = query.in("feature", ["image", "video"]);
  const { count, error } = await query;
  if (error) {
    console.error("[usage] could not check the daily limit", error.message);
    return null;
  }
  if ((count ?? 0) < limit) return null;
  return kind === "media"
    ? `You have reached today's limit of ${limit} images and videos. It resets over the next 24 hours.`
    : `You have reached today's limit of ${limit} AI requests. It resets over the next 24 hours; an admin can raise it.`;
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
 *
 * Written with the server's own key: people cannot add to the log themselves, so
 * nobody can record events in their own name or leave theirs out. `supabase` is
 * only used if the server key is missing (local development).
 */
export function audit(supabase: SupabaseClient, event: AuditEvent): Promise<void> {
  return keepAlive(writeAudit(supabase, event));
}

async function writeAudit(supabase: SupabaseClient, event: AuditEvent) {
  try {
    const db = createAdminClient() ?? supabase;
    const { error } = await db.from("audit_log").insert({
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

/**
 * Records are written without holding up the reply (callers often `void` them), so the
 * server is told to keep running until each write finishes; otherwise Vercel may stop the
 * function as soon as the reply is sent and the record is lost.
 */
export function keepAlive(write: Promise<void>): Promise<void> {
  try {
    after(() => write);
  } catch {
    // Outside a request (a script or test): nothing to keep alive.
  }
  return write;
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
export function recordUsage(supabase: SupabaseClient, usage: UsageEvent): Promise<void> {
  return keepAlive(writeUsage(supabase, usage));
}

async function writeUsage(supabase: SupabaseClient, usage: UsageEvent) {
  try {
    const db = createAdminClient() ?? supabase;
    const { error } = await db.from("ai_usage").insert({
      user_id: usage.userId,
      feature: usage.feature,
      model: usage.model,
      input_chars: Math.round(usage.inputChars ?? 0),
      output_chars: Math.round(usage.outputChars ?? 0),
      input_tokens: usage.inputTokens ?? null,
      output_tokens: usage.outputTokens ?? null,
      units: usage.units ?? null,
    });
    if (error) throw new Error(error.message);
  } catch (error) {
    console.error("[usage] could not be stored", error);
  }
}

/** Total characters in a set of chat messages, for usage records. */
export const charsIn = (messages: { content?: unknown }[]) =>
  messages.reduce((sum, m) => sum + (typeof m.content === "string" ? m.content.length : 0), 0);
