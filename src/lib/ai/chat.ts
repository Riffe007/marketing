import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import type OpenAI from "openai";
import { ProviderError } from "./errors";

/**
 * One way for the hub to talk to any chat model. Conversations are kept (and stored in the
 * database) in OpenAI's message format; each provider's adapter translates them:
 *
 * - OpenAI through its Responses API, which its current models need for tools.
 * - OpenAI-compatible providers (Gemini, OpenRouter, others) through Chat Completions.
 * - Claude through Anthropic's own SDK and its Messages API, which Anthropic supports for
 *   production use (its OpenAI-compatible endpoint is meant for testing only).
 */

export type ChatMessage = OpenAI.Chat.Completions.ChatCompletionMessageParam;

export type ChatTool = { name: string; description: string; parameters: Record<string, unknown> };

export type ChatRequest = {
  model: string;
  /** The conversation, which may start with system messages. */
  messages: ChatMessage[];
  tools?: ChatTool[];
  /** Ask for a single JSON object. A schema is enforced where the provider supports it. */
  json?: { schema?: Record<string, unknown> };
  maxTokens?: number;
  signal?: AbortSignal;
  timeoutMs?: number;
};

export type ToolCall = { id: string; name: string; arguments: string };

export type ChatResult = {
  text: string;
  toolCalls: ToolCall[];
  /** The assistant turn, to append to the conversation when the run continues with tool results. */
  message: ChatMessage;
  usage: { inputTokens?: number; outputTokens?: number };
  stopReason: "end" | "tool_use" | "max_tokens" | "refusal" | "other";
};

/** The answer's text as it arrives; `result()` gives the whole answer once it has finished. */
export interface ChatStream extends AsyncIterable<string> {
  result(): Promise<ChatResult>;
}

export interface ChatClient {
  readonly provider: "openai" | "anthropic";
  stream(request: ChatRequest): ChatStream;
  complete(request: ChatRequest): Promise<ChatResult>;
}

/** Shown in place of an answer the model declined to give. */
export const DECLINED_NOTICE = "[The AI model declined to answer this request. Try rewording it.]";

/** Wraps a generator of text pieces (returning the result) as a ChatStream. */
function chatStream(source: () => AsyncGenerator<string, ChatResult>): ChatStream {
  let started = false;
  let resolve!: (result: ChatResult) => void;
  let reject!: (error: unknown) => void;
  const finished = new Promise<ChatResult>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  finished.catch(() => {});

  async function* run() {
    const generator = source();
    try {
      while (true) {
        const step = await generator.next();
        if (step.done) {
          resolve(step.value);
          return;
        }
        yield step.value;
      }
    } catch (error) {
      reject(error);
      throw error;
    }
  }

  const stream: ChatStream = {
    [Symbol.asyncIterator]() {
      if (started) throw new Error("A chat stream can only be read once.");
      started = true;
      return run();
    },
    async result() {
      if (!started) {
        for await (const piece of stream) void piece;
      }
      return finished;
    },
  };
  return stream;
}

const textOf = (content: unknown): string => {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => (part && typeof part === "object" && "text" in part && typeof part.text === "string" ? part.text : ""))
      .join("");
  }
  return "";
};

// OpenAI-compatible providers -----------------------------------------------------------------------

export class OpenAIChat implements ChatClient {
  readonly provider = "openai" as const;
  constructor(private readonly client: OpenAI) {}

  private body(request: ChatRequest) {
    return {
      model: request.model,
      messages: request.messages,
      ...(request.tools?.length
        ? {
            tools: request.tools.map((tool) => ({
              type: "function" as const,
              function: { name: tool.name, description: tool.description, parameters: tool.parameters },
            })),
          }
        : {}),
      ...(request.json ? { response_format: { type: "json_object" as const } } : {}),
      ...(request.maxTokens ? { max_completion_tokens: request.maxTokens } : {}),
    };
  }

  private options(request: ChatRequest) {
    return { signal: request.signal, ...(request.timeoutMs ? { timeout: request.timeoutMs, maxRetries: 1 } : {}) };
  }

  stream(request: ChatRequest): ChatStream {
    const { client } = this;
    const body = this.body(request);
    const options = this.options(request);
    return chatStream(async function* () {
      const stream = await client.chat.completions.create(
        { ...body, stream: true, stream_options: { include_usage: true } },
        options,
      );
      let text = "";
      let finish: string | null = null;
      const usage: ChatResult["usage"] = {};
      const calls: { id: string; name: string; args: string }[] = [];
      for await (const chunk of stream) {
        if (chunk.usage) {
          usage.inputTokens = chunk.usage.prompt_tokens ?? undefined;
          usage.outputTokens = chunk.usage.completion_tokens ?? undefined;
        }
        const choice = chunk.choices[0];
        if (choice?.finish_reason) finish = choice.finish_reason;
        const delta = choice?.delta;
        if (delta?.content) {
          text += delta.content;
          yield delta.content;
        }
        for (const part of delta?.tool_calls ?? []) {
          const call = (calls[part.index] ??= { id: "", name: "", args: "" });
          if (part.id) call.id = part.id;
          if (part.function?.name) call.name = part.function.name;
          if (part.function?.arguments) call.args += part.function.arguments;
        }
      }
      return openAIResult(
        text,
        calls.filter(Boolean).map((c) => ({ id: c.id, name: c.name, arguments: c.args || "{}" })),
        finish,
        usage,
      );
    });
  }

  async complete(request: ChatRequest): Promise<ChatResult> {
    const completion = await this.client.chat.completions.create(this.body(request), this.options(request));
    const choice = completion.choices[0];
    const calls = (choice?.message?.tool_calls ?? [])
      .filter((call) => call.type === "function")
      .map((call) => ({ id: call.id, name: call.function.name, arguments: call.function.arguments || "{}" }));
    return openAIResult(choice?.message?.content ?? "", calls, choice?.finish_reason ?? null, {
      inputTokens: completion.usage?.prompt_tokens,
      outputTokens: completion.usage?.completion_tokens,
    });
  }
}

function openAIResult(text: string, toolCalls: ToolCall[], finish: string | null, usage: ChatResult["usage"]): ChatResult {
  const message: ChatMessage = toolCalls.length
    ? {
        role: "assistant",
        content: text || null,
        tool_calls: toolCalls.map((call) => ({
          id: call.id,
          type: "function" as const,
          function: { name: call.name, arguments: call.arguments },
        })),
      }
    : { role: "assistant", content: text };
  const stopReason: ChatResult["stopReason"] =
    finish === "tool_calls" || toolCalls.length
      ? "tool_use"
      : finish === "length"
        ? "max_tokens"
        : finish === "content_filter"
          ? "refusal"
          : "end";
  return { text, toolCalls, message, usage, stopReason };
}

// OpenAI ------------------------------------------------------------------------------------------

type ResponseItem = OpenAI.Responses.ResponseInputItem;

/**
 * OpenAI's own output for an assistant turn produced in this run (its encrypted reasoning
 * included), so it goes back in order while the run continues. Never stored, like claudeTurns.
 */
const openAITurns = new WeakMap<object, ResponseItem[]>();

/** Chat-format conversation → the Responses API's list of items. */
export function toResponseItems(messages: ChatMessage[]): ResponseItem[] {
  return messages.flatMap((message): ResponseItem[] => {
    switch (message.role) {
      case "system":
      case "developer":
        // Kept in the input, not `instructions`: JSON replies need the word "JSON" in the input.
        return [{ role: "developer", content: textOf(message.content) }];
      case "user":
        return [{ role: "user", content: textOf(message.content) }];
      case "assistant": {
        const native = openAITurns.get(message);
        if (native) return native;
        const text = textOf(message.content);
        return [
          ...(text ? [{ role: "assistant" as const, content: text }] : []),
          ...(message.tool_calls ?? []).flatMap((call) =>
            call.type === "function"
              ? [{ type: "function_call" as const, call_id: call.id, name: call.function.name, arguments: call.function.arguments || "{}" }]
              : [],
          ),
        ];
      }
      case "tool":
        return [{ type: "function_call_output", call_id: message.tool_call_id, output: textOf(message.content) }];
      default:
        return [];
    }
  });
}

export class OpenAIResponsesChat implements ChatClient {
  readonly provider = "openai" as const;
  constructor(private readonly client: OpenAI) {}

  stream(request: ChatRequest): ChatStream {
    const { client } = this;
    return chatStream(async function* () {
      const events = await client.responses.create(
        {
          model: request.model,
          input: toResponseItems(request.messages),
          // Conversations are kept in the hub's own database, not at OpenAI.
          store: false,
          stream: true,
          ...(request.tools?.length
            ? {
                tools: request.tools.map((tool) => ({
                  type: "function" as const,
                  name: tool.name,
                  description: tool.description,
                  parameters: tool.parameters,
                  strict: false,
                })),
              }
            : {}),
          ...(request.json ? { text: { format: { type: "json_object" as const } } } : {}),
          ...(request.maxTokens ? { max_output_tokens: request.maxTokens } : {}),
        },
        { signal: request.signal, ...(request.timeoutMs ? { timeout: request.timeoutMs, maxRetries: 1 } : {}) },
      );
      let text = "";
      let refused = false;
      let final: OpenAI.Responses.Response | undefined;
      for await (const event of events) {
        if (event.type === "response.output_text.delta") {
          text += event.delta;
          yield event.delta;
        } else if (event.type === "response.refusal.done") refused = true;
        else if (event.type === "response.completed" || event.type === "response.incomplete") final = event.response;
        else if (event.type === "response.failed") throw new ProviderError(event.response.error?.message ?? "OpenAI could not answer.", event.response.error?.code);
        else if (event.type === "error") throw new ProviderError(event.message, event.code);
      }
      if (!final) throw new Error("OpenAI's answer was cut off.");
      const reason = final.incomplete_details?.reason;
      if (reason === "content_filter") refused = true;
      if (refused) {
        const notice = `${text ? "\n\n" : ""}${DECLINED_NOTICE}`;
        text += notice;
        yield notice;
      }
      // A turn cut off mid-way may hold an incomplete tool call, so its calls are not run.
      const calls =
        reason || refused
          ? []
          : final.output.flatMap((item) =>
              item.type === "function_call" ? [{ id: item.call_id, name: item.name, arguments: item.arguments || "{}" }] : [],
            );
      const finish = refused ? "content_filter" : reason === "max_output_tokens" ? "length" : null;
      const result = openAIResult(text, calls, finish, {
        inputTokens: final.usage?.input_tokens,
        outputTokens: final.usage?.output_tokens,
      });
      if (calls.length) openAITurns.set(result.message, final.output as ResponseItem[]);
      return result;
    });
  }

  /** Streamed underneath, so a long answer is not cut off by a request time limit. */
  complete(request: ChatRequest): Promise<ChatResult> {
    return this.stream(request).result();
  }
}

// Claude ------------------------------------------------------------------------------------------

type ClaudeBlock = Anthropic.Beta.BetaContentBlockParam;
type ClaudeMessage = Anthropic.Beta.BetaMessageParam;

/** Room for a long answer. Every current Claude model can write at least this much. */
const CLAUDE_MAX_TOKENS = 32_000;

/**
 * Models that accept Anthropic's server-side fallback: when the model declines a request, the
 * API answers it with a suitable other model in the same call instead of returning nothing.
 */
const FALLBACK_MODELS = /^claude-(fable-5|mythos-5|opus-5|sonnet-5-[56])/;
const FALLBACK_BETA = "server-side-fallback-2026-07-01";

/**
 * Claude's own blocks for an assistant turn produced in this run (its reasoning included), so
 * they go back exactly as received while the run continues. They are never stored: a saved
 * conversation keeps only the text and tool calls, which Claude accepts.
 */
const claudeTurns = new WeakMap<object, ClaudeBlock[]>();

/** Claude accepts tool ids made of letters, digits, _ and -. */
const toolId = (id: string) => id.replace(/[^a-zA-Z0-9_-]/g, "_") || "call";

/** OpenAI-format conversation → Claude's system prompt and messages. */
export function toClaudeMessages(messages: ChatMessage[]): { system: string; messages: ClaudeMessage[] } {
  const system: string[] = [];
  const out: ClaudeMessage[] = [];
  const push = (role: "user" | "assistant", blocks: ClaudeBlock[]) => {
    if (!blocks.length) return;
    const last = out[out.length - 1];
    if (last && last.role === role && Array.isArray(last.content)) last.content.push(...blocks);
    else out.push({ role, content: [...blocks] });
  };

  for (const message of messages) {
    switch (message.role) {
      case "system":
      case "developer": {
        const text = textOf(message.content).trim();
        if (text) system.push(text);
        break;
      }
      case "user": {
        const text = textOf(message.content);
        if (text.trim()) push("user", [{ type: "text", text }]);
        break;
      }
      case "assistant": {
        const native = claudeTurns.get(message);
        if (native) {
          push("assistant", native);
          break;
        }
        const blocks: ClaudeBlock[] = [];
        const text = textOf(message.content);
        if (text.trim()) blocks.push({ type: "text", text });
        for (const call of message.tool_calls ?? []) {
          if (call.type !== "function") continue;
          let input: Record<string, unknown> = {};
          try {
            const parsed = JSON.parse(call.function.arguments || "{}");
            if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) input = parsed;
          } catch {
            // Arguments that were not valid JSON were answered with an error; send an empty input.
          }
          blocks.push({ type: "tool_use", id: toolId(call.id), name: call.function.name, input });
        }
        push("assistant", blocks);
        break;
      }
      case "tool":
        push("user", [{ type: "tool_result", tool_use_id: toolId(message.tool_call_id), content: textOf(message.content) || "(empty)" }]);
        break;
      default:
        break;
    }
  }
  // A conversation must open with the person speaking.
  if (out[0]?.role === "assistant") out.unshift({ role: "user", content: [{ type: "text", text: "(The conversation so far.)" }] });
  return { system: system.join("\n\n"), messages: out };
}

export class ClaudeChat implements ChatClient {
  readonly provider = "anthropic" as const;
  constructor(private readonly client: Anthropic) {}

  private params(request: ChatRequest) {
    const { system, messages } = toClaudeMessages(request.messages);
    const schema = request.json?.schema;
    // Without a schema, the instruction asks for JSON; callers read the object out of the reply.
    const jsonNote = request.json && !schema ? "\n\nReply with a single JSON object and nothing else: no code fences, no commentary." : "";
    const fallback = FALLBACK_MODELS.test(request.model);
    return {
      model: request.model,
      max_tokens: request.maxTokens ?? CLAUDE_MAX_TOKENS,
      messages,
      ...(system || jsonNote ? { system: system + jsonNote } : {}),
      ...(request.tools?.length
        ? {
            tools: request.tools.map((tool) => ({
              name: tool.name,
              description: tool.description,
              input_schema: { type: "object" as const, ...tool.parameters },
            })),
          }
        : {}),
      ...(schema ? { output_config: { format: { type: "json_schema" as const, schema } } } : {}),
      // Caches the repeated start of the request (instructions, tools, earlier turns) between steps.
      cache_control: { type: "ephemeral" as const },
      ...(fallback ? { betas: [FALLBACK_BETA], fallbacks: "default" as const } : {}),
    };
  }

  private options(request: ChatRequest) {
    return { signal: request.signal, ...(request.timeoutMs ? { timeout: request.timeoutMs, maxRetries: 1 } : {}) };
  }

  stream(request: ChatRequest): ChatStream {
    const { client } = this;
    const params = this.params(request);
    const options = this.options(request);
    return chatStream(async function* () {
      const stream = client.beta.messages.stream(params, options);
      for await (const event of stream) {
        if (event.type === "content_block_delta" && event.delta.type === "text_delta") yield event.delta.text;
      }
      const final = await stream.finalMessage();
      if (final.stop_reason === "refusal") yield `${claudeText(final.content) ? "\n\n" : ""}${DECLINED_NOTICE}`;
      return claudeResult(final);
    });
  }

  async complete(request: ChatRequest): Promise<ChatResult> {
    // Streamed underneath, so a long answer is not cut off by a request time limit.
    const final = await this.client.beta.messages.stream(this.params(request), this.options(request)).finalMessage();
    const result = claudeResult(final);
    if (result.stopReason === "refusal" && !result.text) result.text = DECLINED_NOTICE;
    return result;
  }
}

const claudeText = (content: Anthropic.Beta.BetaContentBlock[]) =>
  content.map((block) => (block.type === "text" ? block.text : "")).join("");

function claudeResult(final: Anthropic.Beta.BetaMessage): ChatResult {
  const text = claudeText(final.content);
  // A turn cut off mid-way may hold an incomplete tool call, so its calls are not run.
  const toolCalls: ToolCall[] =
    final.stop_reason === "max_tokens" || String(final.stop_reason) === "schema_enforcement_failed"
      ? []
      : final.content.flatMap((block) =>
          block.type === "tool_use" ? [{ id: block.id, name: block.name, arguments: JSON.stringify(block.input ?? {}) }] : [],
        );
  const message: ChatMessage = toolCalls.length
    ? {
        role: "assistant",
        content: text || null,
        tool_calls: toolCalls.map((call) => ({ id: call.id, type: "function" as const, function: { name: call.name, arguments: call.arguments } })),
      }
    : { role: "assistant", content: text };
  // Kept for this run only, so Claude's reasoning goes back unchanged with the tool results.
  if (toolCalls.length) claudeTurns.set(message, final.content as unknown as ClaudeBlock[]);
  const usage = final.usage;
  const stopReason: ChatResult["stopReason"] =
    final.stop_reason === "tool_use"
      ? "tool_use"
      : final.stop_reason === "max_tokens"
        ? "max_tokens"
        : final.stop_reason === "refusal"
          ? "refusal"
          : final.stop_reason === "end_turn" || final.stop_reason === "stop_sequence"
            ? "end"
            : "other";
  return {
    text,
    toolCalls,
    message,
    usage: {
      inputTokens: (usage.input_tokens ?? 0) + (usage.cache_read_input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0),
      outputTokens: usage.output_tokens,
    },
    stopReason,
  };
}
