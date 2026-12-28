import { describe, expect, it } from "vitest";
import { runAgent, type AgentEvent } from "@/lib/agent-runner";
import { DECLINED_NOTICE, OpenAIChat, OpenAIResponsesChat, toResponseItems } from "@/lib/ai/chat";
import { chatClientFor, type ProviderRow } from "@/lib/models";
import { VIDEO_ENABLED } from "@/lib/media";
import { NAV } from "@/lib/navigation";

type Event = Record<string, unknown>;

function fakeOpenAI(turns: Event[][]) {
  const requests: Record<string, unknown>[] = [];
  const client = {
    responses: {
      create: async (body: Record<string, unknown>) => {
        requests.push(structuredClone(body));
        const events = turns.shift()!;
        return (async function* () {
          yield* events;
        })();
      },
    },
  };
  return { chat: new OpenAIResponsesChat(client as never), requests };
}

const done = (output: Event[], extra: Event = {}): Event => ({
  type: "response.completed",
  response: { output, usage: { input_tokens: 7, output_tokens: 3 }, ...extra },
});

describe("OpenAI through the Responses API", () => {
  it("rebuilds a saved conversation, tool calls included", () => {
    expect(
      toResponseItems([
        { role: "system", content: "Be brief." },
        { role: "user", content: "Go" },
        { role: "assistant", content: "On it", tool_calls: [{ id: "c1", type: "function", function: { name: "go", arguments: "{}" } }] },
        { role: "tool", tool_call_id: "c1", content: "done" },
      ]),
    ).toEqual([
      { role: "developer", content: "Be brief." },
      { role: "user", content: "Go" },
      { role: "assistant", content: "On it" },
      { type: "function_call", call_id: "c1", name: "go", arguments: "{}" },
      { type: "function_call_output", call_id: "c1", output: "done" },
    ]);
  });

  it("runs an agent's tool and sends the model's reasoning back with the result", async () => {
    const turn = [
      { type: "reasoning", id: "rs_1", encrypted_content: "secret", summary: [] },
      { type: "function_call", id: "fc_1", call_id: "c1", name: "look_up", arguments: '{"q":"x"}' },
    ];
    const { chat, requests } = fakeOpenAI([
      [done(turn)],
      [{ type: "response.output_text.delta", delta: "Found it" }, done([])],
    ]);
    const events: AgentEvent[] = [];
    let ran: unknown;
    await runAgent({
      chat,
      model: "gpt-6.1-terra",
      system: "s",
      conversation: [{ role: "user", content: "find x" }],
      tools: [
        {
          name: "look_up", label: "Look up", description: "d", groupId: null,
          parameters: { type: "object", properties: {} },
          execute: async (args: unknown) => {
            ran = args;
            return { ok: true };
          },
        },
      ],
      contextFor: () => ({ config: {} }),
      emit: (event: AgentEvent) => events.push(event),
      needsApproval: () => false,
      onPause: async () => "run",
    } as never);
    expect(ran).toEqual({ q: "x" });
    expect(requests[0]).toMatchObject({ store: false, tools: [{ type: "function", name: "look_up", strict: false }] });
    const input = requests[1].input as Event[];
    expect(input.slice(-3, -1)).toEqual(turn);
    expect(input.at(-1)).toMatchObject({ type: "function_call_output", call_id: "c1" });
    expect(events).toContainEqual({ type: "text", delta: "Found it" });
  });

  it("asks for JSON and reports usage", async () => {
    const { chat, requests } = fakeOpenAI([[{ type: "response.output_text.delta", delta: "{}" }, done([])]]);
    const result = await chat.complete({ model: "m", json: {}, maxTokens: 50, messages: [{ role: "user", content: "JSON" }] });
    expect(result).toMatchObject({ text: "{}", stopReason: "end", usage: { inputTokens: 7, outputTokens: 3 } });
    expect(requests[0]).toMatchObject({ text: { format: { type: "json_object" } }, max_output_tokens: 50 });
  });

  it("does not run a tool call that was cut off", async () => {
    const call = { type: "function_call", call_id: "c1", name: "go", arguments: '{"a' };
    const { chat } = fakeOpenAI([[{ ...done([call], { incomplete_details: { reason: "max_output_tokens" } }), type: "response.incomplete" }]]);
    expect(await chat.complete({ model: "m", messages: [] })).toMatchObject({ toolCalls: [], stopReason: "max_tokens" });
  });

  it("says so when the model declines, and fails when OpenAI fails", async () => {
    const { chat } = fakeOpenAI([
      [{ type: "response.refusal.done", refusal: "no" }, done([])],
      [{ type: "response.failed", response: { error: { message: "overloaded" } } }],
    ]);
    expect(await chat.complete({ model: "m", messages: [] })).toMatchObject({ text: DECLINED_NOTICE, stopReason: "refusal" });
    await expect(chat.complete({ model: "m", messages: [] })).rejects.toThrow("overloaded");
  });

  it("is used for OpenAI only, not for compatible providers", () => {
    const row = (preset: string, base_url: string | null): ProviderRow => ({ id: "p", name: "p", preset, base_url, key_env: null });
    expect(chatClientFor(row("openai", null), "k")).toBeInstanceOf(OpenAIResponsesChat);
    expect(chatClientFor(row("google", "https://example.com/v1"), "k")).toBeInstanceOf(OpenAIChat);
  });
});

it("video is out of the menu while it is off", () => {
  expect(VIDEO_ENABLED).toBe(false);
  expect(NAV.flatMap((s) => s.items).map((i) => i.href)).not.toContain("/video");
});
