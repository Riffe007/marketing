import type OpenAI from "openai";
import type { RegisteredTool } from "@/lib/tools";
import type { PreviewField, ToolContext } from "@/lib/tools/types";

export type ApprovalAction = { id: string; label: string; fields: PreviewField[] };

export type AgentEvent =
  | { type: "text"; delta: string }
  | { type: "tool_start"; id: string; name: string; label: string; sideEffect: boolean }
  | { type: "tool_end"; id: string; ok: boolean; summary: string; image?: string }
  | { type: "approval"; runId: string; actions: ApprovalAction[] }
  | { type: "error"; message: string }
  | { type: "done" };

export type Message = OpenAI.Chat.Completions.ChatCompletionMessageParam;

/** A tool call that acts for real and is waiting for the advisor's decision. */
export type PendingCall = { id: string; name: string; args: Record<string, unknown> };

type RunOptions = {
  client: OpenAI;
  model: string;
  system: string;
  /** The conversation so far, without the system message. */
  conversation: Message[];
  /** Set when continuing a paused run: the held calls and the advisor's decision on each. */
  resume?: { pending: PendingCall[]; approved: Record<string, boolean> };
  tools: RegisteredTool[];
  /** Builds the context for a tool, including its integration's saved settings. */
  contextFor: (tool: RegisteredTool) => ToolContext;
  /** Whether this call must wait for sign-off before it runs (decided by the policy module). */
  needsApproval: (tool: RegisteredTool, args: Record<string, unknown>) => boolean;
  /** Stores a paused run and returns its id. */
  onPause: (conversation: Message[], pending: PendingCall[]) => Promise<string>;
  emit: (event: AgentEvent) => void;
  maxSteps?: number;
};

const DECLINED =
  "The advisor reviewed this action and declined it, so it was NOT carried out. Do not try it again unless they ask; tell them it was not done and ask what they would like changed.";

const summarize = (value: unknown) => {
  const text = typeof value === "string" ? value : JSON.stringify(value);
  return text.length > 240 ? `${text.slice(0, 240)}…` : text;
};

const defaultPreview = (args: Record<string, unknown>): PreviewField[] =>
  Object.entries(args).map(([label, value]) => ({
    label,
    value: typeof value === "string" ? value : JSON.stringify(value, null, 2),
  }));

/**
 * Runs the model in a loop: it may answer, or ask for tools, whose results are
 * fed back until it produces a final answer or maxSteps is reached.
 *
 * Calls that need approval never run straight away. The run pauses, the advisor
 * is shown exactly what would be sent, and the run continues only once they
 * have approved or declined each action.
 */
export async function runAgent({
  client,
  model,
  system,
  conversation: history,
  resume,
  tools,
  contextFor,
  needsApproval,
  onPause,
  emit,
  maxSteps = 8,
}: RunOptions) {
  const conversation: Message[] = [{ role: "system", content: system }, ...history];
  const toolSpecs = tools.map((tool) => ({
    type: "function" as const,
    function: { name: tool.name, description: tool.description, parameters: tool.parameters },
  }));

  async function execute(call: PendingCall, tool: RegisteredTool | undefined) {
    emit({
      type: "tool_start",
      id: call.id,
      name: call.name,
      label: tool?.label ?? call.name,
      sideEffect: Boolean(tool?.sideEffect),
    });
    let result: unknown;
    let ok = true;
    try {
      if (!tool) throw new Error(`The tool "${call.name}" is not available to this agent.`);
      result = await tool.execute(call.args, contextFor(tool));
    } catch (error) {
      ok = false;
      result = { error: error instanceof Error ? error.message : "The tool failed." };
    }
    // A tool that made an image returns its address, so the chat can show it.
    const image =
      result && typeof result === "object" && "image_url" in result && typeof result.image_url === "string"
        ? result.image_url
        : undefined;
    emit({ type: "tool_end", id: call.id, ok, summary: summarize(result), image });
    record(call.id, result);
  }

  function record(callId: string, result: unknown) {
    conversation.push({
      role: "tool",
      tool_call_id: callId,
      content: (typeof result === "string" ? result : JSON.stringify(result)).slice(0, 12000),
    });
  }

  if (resume) {
    for (const call of resume.pending) {
      if (resume.approved[call.id] === true) {
        await execute(call, tools.find((t) => t.name === call.name));
      } else {
        record(call.id, DECLINED);
      }
    }
  }

  for (let step = 0; step < maxSteps; step++) {
    const stream = await client.chat.completions.create({
      model,
      messages: conversation,
      stream: true,
      ...(toolSpecs.length ? { tools: toolSpecs } : {}),
    });

    let text = "";
    const calls: { id: string; name: string; args: string }[] = [];

    for await (const chunk of stream) {
      const delta = chunk.choices[0]?.delta;
      if (delta?.content) {
        text += delta.content;
        emit({ type: "text", delta: delta.content });
      }
      for (const part of delta?.tool_calls ?? []) {
        const call = (calls[part.index] ??= { id: "", name: "", args: "" });
        if (part.id) call.id = part.id;
        if (part.function?.name) call.name = part.function.name;
        if (part.function?.arguments) call.args += part.function.arguments;
      }
    }

    const requested = calls.filter(Boolean);
    if (!requested.length) return;

    conversation.push({
      role: "assistant",
      content: text || null,
      tool_calls: requested.map((call) => ({
        id: call.id,
        type: "function" as const,
        function: { name: call.name, arguments: call.args || "{}" },
      })),
    });

    // Calls that need no sign-off run now; the rest are held for approval.
    const held: { call: PendingCall; tool: RegisteredTool }[] = [];
    for (const raw of requested) {
      const tool = tools.find((t) => t.name === raw.name);
      let args: Record<string, unknown>;
      try {
        args = raw.args ? JSON.parse(raw.args) : {};
      } catch {
        record(raw.id, { error: "The arguments were not valid JSON." });
        continue;
      }
      const call = { id: raw.id, name: raw.name, args };
      if (tool && needsApproval(tool, args)) held.push({ call, tool });
      else await execute(call, tool);
    }

    if (held.length) {
      const pending = held.map((h) => h.call);
      const runId = await onPause(conversation.slice(1), pending);
      emit({
        type: "approval",
        runId,
        actions: held.map(({ call, tool }) => ({
          id: call.id,
          label: tool.label,
          fields: tool.preview?.(call.args, contextFor(tool).config) ?? defaultPreview(call.args),
        })),
      });
      return;
    }
  }

  emit({
    type: "text",
    delta: "\n\n[Stopped: this task needed more steps than an agent is allowed in one run.]",
  });
}
