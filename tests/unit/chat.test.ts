import { describe, expect, it } from "vitest";
import { ClaudeChat, DECLINED_NOTICE, OpenAIChat, toClaudeMessages, type ChatMessage } from "@/lib/ai/chat";
import { runAgent, type AgentEvent } from "@/lib/agent-runner";

/** A fake Anthropic client whose stream sends these text pieces and then this final message. */
function fakeClaude(turns: { pieces: string[]; final: Record<string, unknown> }[]) {
  const requests: Record<string, unknown>[] = [];
  const client = {
    beta: {
      messages: {
        stream(params: Record<string, unknown>) {
          // A copy, since the caller keeps adding to the same conversation.
          requests.push(structuredClone(params));
          const turn = turns.shift()!;
          return {
            async *[Symbol.asyncIterator]() {
              for (const text of turn.pieces) yield { type: "content_block_delta", index: 0, delta: { type: "text_delta", text } };
            },
            finalMessage: async () => ({ usage: { input_tokens: 10, output_tokens: 5 }, ...turn.final }),
          };
        },
      },
    },
  };
  return { chat: new ClaudeChat(client as never), requests };
}

describe("conversations translated for Claude", () => {
  it("moves system messages to the system prompt and pairs tool calls with their results", () => {
    const messages: ChatMessage[] = [
      { role: "system", content: "Be brief." },
      { role: "user", content: "Make a page" },
      {
        role: "assistant",
        content: null,
        tool_calls: [
          { id: "call_1", type: "function", function: { name: "build", arguments: '{"name":"Hiring fair"}' } },
          { id: "call.2", type: "function", function: { name: "look", arguments: "not json" } },
        ],
      },
      { role: "tool", tool_call_id: "call_1", content: '{"ok":true}' },
      { role: "tool", tool_call_id: "call.2", content: "" },
      { role: "user", content: "Thanks" },
    ];
    const { system, messages: out } = toClaudeMessages(messages);
    expect(system).toBe("Be brief.");
    expect(out).toEqual([
      { role: "user", content: [{ type: "text", text: "Make a page" }] },
      {
        role: "assistant",
        content: [
          { type: "tool_use", id: "call_1", name: "build", input: { name: "Hiring fair" } },
          { type: "tool_use", id: "call_2", name: "look", input: {} },
        ],
      },
      {
        // Both results in one message, then the person's next words.
        role: "user",
        content: [
          { type: "tool_result", tool_use_id: "call_1", content: '{"ok":true}' },
          { type: "tool_result", tool_use_id: "call_2", content: "(empty)" },
          { type: "text", text: "Thanks" },
        ],
      },
    ]);
  });

  it("always opens with the person speaking", () => {
    const { messages } = toClaudeMessages([{ role: "assistant", content: "Hello" }, { role: "user", content: "Hi" }]);
    expect(messages[0].role).toBe("user");
    expect(messages[1]).toEqual({ role: "assistant", content: [{ type: "text", text: "Hello" }] });
  });
});

describe("Claude through Anthropic's SDK", () => {
  it("streams the text and reports the result and usage", async () => {
    const { chat, requests } = fakeClaude([
      { pieces: ["Hel", "lo"], final: { content: [{ type: "text", text: "Hello" }], stop_reason: "end_turn" } },
    ]);
    const stream = chat.stream({ model: "claude-opus-5-5", messages: [{ role: "system", content: "Rules" }, { role: "user", content: "Hi" }] });
    const pieces: string[] = [];
    for await (const piece of stream) pieces.push(piece);
    const result = await stream.result();
    expect(pieces).toEqual(["Hel", "lo"]);
    expect(result).toMatchObject({ text: "Hello", stopReason: "end", usage: { inputTokens: 10, outputTokens: 5 } });
    expect(requests[0]).toMatchObject({
      model: "claude-opus-5-5",
      system: "Rules",
      max_tokens: 32000,
      cache_control: { type: "ephemeral" },
      // The current models answer a declined request with a fallback model instead of nothing.
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
    });
  });

  it("does not ask older models for fallbacks", async () => {
    const { chat, requests } = fakeClaude([{ pieces: [], final: { content: [{ type: "text", text: "x" }], stop_reason: "end_turn" } }]);
    await chat.complete({ model: "claude-haiku-4-5", messages: [{ role: "user", content: "Hi" }] });
    expect(requests[0]).not.toHaveProperty("fallbacks");
    expect(requests[0]).not.toHaveProperty("betas");
  });

  it("holds the answer to a schema when one is given, and asks plainly otherwise", async () => {
    const schema = { type: "object", properties: {}, additionalProperties: false };
    const { chat, requests } = fakeClaude([
      { pieces: [], final: { content: [{ type: "text", text: "{}" }], stop_reason: "end_turn" } },
      { pieces: [], final: { content: [{ type: "text", text: "{}" }], stop_reason: "end_turn" } },
    ]);
    await chat.complete({ model: "claude-opus-5-5", json: { schema }, messages: [{ role: "user", content: "Plan" }] });
    await chat.complete({ model: "claude-opus-5-5", json: {}, messages: [{ role: "system", content: "Read" }, { role: "user", content: "Text" }] });
    expect(requests[0].output_config).toEqual({ format: { type: "json_schema", schema } });
    expect(requests[1]).not.toHaveProperty("output_config");
    expect(String(requests[1].system)).toMatch(/^Read\n\nReply with a single JSON object/);
  });

  it("says so when the model declines", async () => {
    const { chat } = fakeClaude([
      { pieces: [], final: { content: [], stop_reason: "refusal" } },
      { pieces: [], final: { content: [], stop_reason: "refusal" } },
    ]);
    const stream = chat.stream({ model: "claude-opus-5-5", messages: [{ role: "user", content: "x" }] });
    const pieces: string[] = [];
    for await (const piece of stream) pieces.push(piece);
    expect(pieces.join("")).toBe(DECLINED_NOTICE);
    expect((await chat.complete({ model: "claude-opus-5-5", messages: [{ role: "user", content: "x" }] })).text).toBe(DECLINED_NOTICE);
  });

  it("never runs a tool call from an answer that was cut off", async () => {
    const { chat } = fakeClaude([
      { pieces: [], final: { content: [{ type: "tool_use", id: "t1", name: "send", input: {} }], stop_reason: "max_tokens" } },
    ]);
    const result = await chat.complete({ model: "claude-opus-5-5", messages: [{ role: "user", content: "x" }] });
    expect(result.toolCalls).toEqual([]);
    expect(result.stopReason).toBe("max_tokens");
  });
});

describe("an agent run with Claude", () => {
  it("runs tools, sends Claude's own turn back with its reasoning, and stores none of it", async () => {
    const thinking = { type: "thinking", thinking: "", signature: "sig-1" };
    const toolUse = { type: "tool_use", id: "toolu_1", name: "lookup", input: { q: "GI Bill" } };
    const { chat, requests } = fakeClaude([
      { pieces: ["Checking. "], final: { content: [thinking, { type: "text", text: "Checking. " }, toolUse], stop_reason: "tool_use" } },
      { pieces: ["Done."], final: { content: [{ type: "text", text: "Done." }], stop_reason: "end_turn" } },
    ]);
    const events: AgentEvent[] = [];
    const usage = await runAgent({
      chat,
      model: "claude-opus-5-5",
      system: "You help SAVI.",
      conversation: [{ role: "user", content: "What is the GI Bill?" }],
      tools: [
        {
          name: "lookup",
          label: "Look it up",
          description: "Looks something up",
          parameters: { type: "object", properties: { q: { type: "string" } } },
          execute: async (args: Record<string, unknown>) => ({ found: args.q }),
        } as never,
      ],
      contextFor: () => ({}) as never,
      needsApproval: () => false,
      onPause: async () => "run",
      emit: (event) => events.push(event),
    });

    expect(events.filter((e) => e.type === "text").map((e) => (e as { delta: string }).delta).join("")).toBe("Checking. Done.");
    expect(events.find((e) => e.type === "tool_end")).toMatchObject({ ok: true });
    expect(usage).toEqual({ inputTokens: 20, outputTokens: 10 });
    // The second request replays the first turn exactly, reasoning included, then the result.
    const second = requests[1].messages as { role: string; content: unknown[] }[];
    expect(second[1]).toEqual({ role: "assistant", content: [thinking, { type: "text", text: "Checking. " }, toolUse] });
    expect(second[2].content[0]).toEqual({ type: "tool_result", tool_use_id: "toolu_1", content: '{"found":"GI Bill"}' });
  });

  it("pauses for approval and saves the conversation without Claude's reasoning", async () => {
    const { chat } = fakeClaude([
      {
        pieces: [],
        final: {
          content: [{ type: "thinking", thinking: "", signature: "s" }, { type: "tool_use", id: "toolu_9", name: "send", input: { to: "a@b.org" } }],
          stop_reason: "tool_use",
        },
      },
    ]);
    let saved: unknown;
    await runAgent({
      chat,
      model: "claude-opus-5-5",
      system: "s",
      conversation: [{ role: "user", content: "Email them" }],
      tools: [{ name: "send", label: "Send", description: "Sends", parameters: { type: "object" }, execute: async () => ({}) } as never],
      contextFor: () => ({ config: {} }) as never,
      needsApproval: () => true,
      onPause: async (conversation) => {
        saved = JSON.parse(JSON.stringify(conversation));
        return "run-1";
      },
      emit: () => {},
    });
    expect(saved).toEqual([
      { role: "user", content: "Email them" },
      {
        role: "assistant",
        content: null,
        tool_calls: [{ id: "toolu_9", type: "function", function: { name: "send", arguments: '{"to":"a@b.org"}' } }],
      },
    ]);
  });
});

describe("OpenAI-compatible providers", () => {
  it("collect streamed tool calls and ask for JSON with response_format", async () => {
    const bodies: Record<string, unknown>[] = [];
    const client = {
      chat: {
        completions: {
          create: async (body: Record<string, unknown>) => {
            bodies.push(body);
            return (async function* () {
              yield { choices: [{ delta: { content: "Hi" } }] };
              yield { choices: [{ delta: { tool_calls: [{ index: 0, id: "call_1", function: { name: "go", arguments: '{"a"' } }] } }] };
              yield { choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: ":1}" } }] }, finish_reason: "tool_calls" }] };
              yield { choices: [], usage: { prompt_tokens: 3, completion_tokens: 2 } };
            })();
          },
        },
      },
    };
    const chat = new OpenAIChat(client as never);
    const stream = chat.stream({ model: "gpt-5-mini", json: {}, messages: [{ role: "user", content: "x" }] });
    const result = await stream.result();
    expect(result.toolCalls).toEqual([{ id: "call_1", name: "go", arguments: '{"a":1}' }]);
    expect(result).toMatchObject({ text: "Hi", stopReason: "tool_use", usage: { inputTokens: 3, outputTokens: 2 } });
    expect(bodies[0]).toMatchObject({ response_format: { type: "json_object" }, stream: true });
  });
});
