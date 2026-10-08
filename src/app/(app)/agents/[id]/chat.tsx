"use client";

import { useRef, useState } from "react";
import type { AgentEvent, ApprovalAction } from "@/lib/agent-runner";

type ToolStep = { id: string; label: string; sideEffect: boolean; status: "running" | "ok" | "failed"; summary?: string };
type Approval = {
  runId: string;
  actions: ApprovalAction[];
  /** The advisor's choice per action; absent until they decide. */
  approved: Record<string, boolean>;
  submitted: boolean;
};
type Turn = {
  role: "user" | "assistant";
  content: string;
  steps: ToolStep[];
  approval?: Approval;
  error?: string;
};

const emptyAssistant = (): Turn => ({ role: "assistant", content: "", steps: [] });

export function AgentChat({ agentId, agentName }: { agentId: string; agentName: string }) {
  const [turns, setTurns] = useState<Turn[]>([]);
  const [input, setInput] = useState("");
  const [running, setRunning] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);

  const awaiting = turns.some((t) => t.approval && !t.approval.submitted);

  // Applies a change to the assistant turn currently being streamed (always the last one).
  const updateLast = (change: (turn: Turn) => Turn) =>
    setTurns((current) => [...current.slice(0, -1), change(current[current.length - 1])]);

  function apply(event: AgentEvent) {
    if (event.type === "text") {
      updateLast((t) => ({ ...t, content: t.content + event.delta }));
    } else if (event.type === "tool_start") {
      updateLast((t) => ({
        ...t,
        steps: [...t.steps, { id: event.id, label: event.label, sideEffect: event.sideEffect, status: "running" }],
      }));
    } else if (event.type === "tool_end") {
      updateLast((t) => ({
        ...t,
        steps: t.steps.map((s) =>
          s.id === event.id ? { ...s, status: event.ok ? "ok" : "failed", summary: event.summary } : s,
        ),
      }));
    } else if (event.type === "approval") {
      updateLast((t) => ({
        ...t,
        approval: { runId: event.runId, actions: event.actions, approved: {}, submitted: false },
      }));
    } else if (event.type === "error") {
      updateLast((t) => ({ ...t, error: event.message }));
    }
    endRef.current?.scrollIntoView({ block: "end" });
  }

  /** Sends a request to the agent and streams its events into the last turn. */
  async function stream(payload: Record<string, unknown>) {
    setRunning(true);
    try {
      const res = await fetch(`/api/agents/${agentId}/run`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!res.ok || !res.body) {
        const data = await res.json().catch(() => null);
        throw new Error(data?.error ?? `The run failed (${res.status}).`);
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";
        for (const line of lines) {
          if (line.trim()) apply(JSON.parse(line) as AgentEvent);
        }
      }
    } catch (error) {
      updateLast((t) => ({ ...t, error: error instanceof Error ? error.message : "The run failed." }));
    } finally {
      setRunning(false);
    }
  }

  function send(event: React.FormEvent) {
    event.preventDefault();
    const message = input.trim();
    if (!message || running || awaiting) return;

    const history = [...turns, { role: "user" as const, content: message, steps: [] }];
    setTurns([...history, emptyAssistant()]);
    setInput("");
    void stream({
      messages: history.filter((t) => t.content).map((t) => ({ role: t.role, content: t.content })),
    });
  }

  /** Records one decision; once every action is decided, the run continues. */
  function decide(turnIndex: number, actionId: string, approve: boolean) {
    const approval = turns[turnIndex].approval;
    if (!approval || approval.submitted || running) return;

    const approved = { ...approval.approved, [actionId]: approve };
    const complete = approval.actions.every((a) => a.id in approved);
    const next = turns.map((t, i) =>
      i === turnIndex ? { ...t, approval: { ...approval, approved, submitted: complete } } : t,
    );

    if (!complete) return setTurns(next);
    setTurns([...next, emptyAssistant()]);
    void stream({ resume: { runId: approval.runId, approved } });
  }

  return (
    <div className="card flex min-h-80 flex-1 flex-col p-0">
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4" aria-live="polite">
        {turns.length === 0 && (
          <p className="py-16 text-center text-sm text-slate-500">
            Tell {agentName} what you need. You will see each step it takes, and nothing is sent or
            posted without your approval.
          </p>
        )}
        {turns.map((turn, index) =>
          turn.role === "user" ? (
            <div key={index} className="flex justify-end">
              <p className="max-w-[85%] whitespace-pre-wrap rounded-2xl rounded-br-md bg-brand-solid px-4 py-2 text-sm text-white">
                {turn.content}
              </p>
            </div>
          ) : (
            <div key={index} className="max-w-[90%] space-y-2">
              {turn.steps.map((step) => (
                <details key={step.id} className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs">
                  <summary className="cursor-pointer text-slate-700">
                    <span
                      className={
                        step.status === "failed"
                          ? "text-red-700"
                          : step.status === "ok"
                            ? "text-emerald-700"
                            : "text-slate-500"
                      }
                    >
                      {step.status === "running" ? "Working" : step.status === "ok" ? "Done" : "Failed"}
                    </span>
                    {" · "}
                    {step.label}
                    {step.sideEffect && (
                      <span className="ml-2 rounded bg-amber-100 px-1.5 py-0.5 font-medium text-amber-900">
                        approved by you
                      </span>
                    )}
                  </summary>
                  {step.summary && <p className="mt-2 break-words font-mono text-slate-600">{step.summary}</p>}
                </details>
              ))}
              {turn.content && (
                <p className="whitespace-pre-wrap rounded-2xl rounded-bl-md bg-slate-100 px-4 py-2 text-sm leading-relaxed text-slate-900">
                  {turn.content}
                </p>
              )}

              {turn.approval?.actions.map((action) => {
                const choice = turn.approval!.approved[action.id];
                return (
                  <section
                    key={action.id}
                    aria-label={`Approval needed: ${action.label}`}
                    className="rounded-xl border-2 border-amber-300 bg-amber-50 p-4"
                  >
                    <p className="text-xs font-semibold uppercase tracking-wide text-amber-900">
                      Needs your approval
                    </p>
                    <h3 className="mt-0.5 font-semibold text-slate-900">{action.label}</h3>
                    <p className="mt-1 text-xs text-slate-600">
                      Nothing has happened yet. This is exactly what will go out if you approve.
                    </p>
                    <dl className="mt-3 space-y-2 rounded-lg border border-amber-200 bg-surface p-3 text-sm">
                      {action.fields.map((field) => (
                        <div key={field.label}>
                          <dt className="text-xs font-medium uppercase tracking-wide text-slate-500">
                            {field.label}
                          </dt>
                          <dd className="whitespace-pre-wrap break-words text-slate-900">
                            {field.value || <span className="text-slate-400">(empty)</span>}
                          </dd>
                        </div>
                      ))}
                    </dl>
                    {choice === undefined ? (
                      <div className="mt-3 flex flex-wrap gap-2">
                        <button
                          type="button"
                          className="btn"
                          onClick={() => decide(index, action.id, true)}
                          disabled={running}
                        >
                          Approve
                        </button>
                        <button
                          type="button"
                          className="btn-secondary"
                          onClick={() => decide(index, action.id, false)}
                          disabled={running}
                        >
                          Decline
                        </button>
                      </div>
                    ) : (
                      <p className={`mt-3 text-sm font-medium ${choice ? "text-emerald-700" : "text-slate-600"}`}>
                        {choice ? "You approved this." : "You declined this. It was not carried out."}
                      </p>
                    )}
                  </section>
                );
              })}

              {!turn.content && !turn.error && !turn.approval && running && index === turns.length - 1 && (
                <p className="text-sm text-slate-500">Thinking…</p>
              )}
              {turn.error && (
                <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">
                  {turn.error}
                </p>
              )}
            </div>
          ),
        )}
        <div ref={endRef} />
      </div>

      <form onSubmit={send} className="flex gap-2 border-t border-slate-200 p-3">
        <textarea
          aria-label={`Message ${agentName}`}
          className="input min-h-11 flex-1 resize-none"
          rows={1}
          placeholder={awaiting ? "Approve or decline above to continue" : "What do you need?"}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              e.currentTarget.form?.requestSubmit();
            }
          }}
          disabled={running || awaiting}
        />
        <button className="btn shrink-0" disabled={running || awaiting || !input.trim()}>
          {running ? "Working…" : "Send"}
        </button>
      </form>
    </div>
  );
}
