import OpenAI from "openai";
import { describe, expect, it } from "vitest";
import { ProviderError, aiProblem } from "@/lib/ai/errors";
import { INTEGRATIONS } from "@/lib/integrations";
import { BUILTIN_TOOLS } from "@/lib/tools/builtin";

const refusal = (status: number, body: object) => OpenAI.APIError.generate(status, { error: body }, undefined, new Headers());

describe("why the AI refused", () => {
  it("names a lack of credit, whichever way it is reported", () => {
    expect(aiProblem(refusal(429, { code: "credit_balance_exhausted", message: "x" }))).toMatch(/no credit/);
    expect(aiProblem(refusal(429, { type: "insufficient_quota", message: "x" }))).toMatch(/no credit/);
    expect(aiProblem(new ProviderError("x", "insufficient_quota"))).toMatch(/no credit/);
    expect(aiProblem(refusal(429, { code: "project_spend_limit_exceeded", message: "x" }))).toMatch(/spending limit/);
    expect(aiProblem(refusal(429, { message: "Rate limit reached" }))).toMatch(/Wait a minute/);
  });
  it("never repeats a key, and keeps the provider's words for admins", () => {
    expect(aiProblem(refusal(401, { message: "Incorrect API key provided: sk-abc" }), true)).not.toContain("sk-");
    expect(aiProblem(refusal(401, { message: "Your API key has expired. Create a new API key to continue." }))).toMatch(/has expired/);
    const bad = refusal(400, { message: "Invalid schema" });
    expect(aiProblem(bad, true)).toContain("Invalid schema");
    expect(aiProblem(bad)).not.toContain("Invalid schema");
    expect(aiProblem(refusal(404, { code: "model_not_found", message: "m" }))).toMatch(/cannot use this model/);
  });
  it("recognises a lost connection and leaves the hub's own errors alone", () => {
    expect(aiProblem(new OpenAI.APIConnectionError({}))).toMatch(/could not be reached/);
    expect(aiProblem(new Error("Agent not found"))).toBeNull();
  });
});

// One malformed tool makes OpenAI refuse the Assistant's whole request.
it("describes every tool in a form OpenAI accepts", () => {
  const tools = [...BUILTIN_TOOLS, ...INTEGRATIONS.flatMap((i) => i.tools)];
  const walk = (s: Record<string, unknown>, at: string) => {
    if (s.type === "array") expect(s.items, `${at} needs items`).toBeTruthy();
    for (const [k, v] of Object.entries((s.properties as object) ?? {})) walk(v, `${at}.${k}`);
    if (s.items) walk(s.items as Record<string, unknown>, `${at}[]`);
  };
  expect(new Set(tools.map((t) => t.name)).size).toBe(tools.length);
  for (const t of tools) {
    expect(t.name).toMatch(/^[a-zA-Z0-9_-]{1,64}$/);
    expect(t.parameters.type).toBe("object");
    walk(t.parameters, t.name);
  }
});
