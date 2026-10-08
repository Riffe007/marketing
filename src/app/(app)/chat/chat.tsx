"use client";

import { useRef, useState } from "react";
import { streamText } from "@/lib/stream-client";

type Turn = { role: "user" | "assistant"; content: string; sources?: string[]; error?: string };

const STARTERS = [
  "Give me five post ideas for this month",
  "Help me plan outreach for an upcoming workshop",
  "Rewrite this to sound warmer: ",
  "What should I say to a veteran asking where to start?",
];

export function Chat({ models }: { models: { id: string; label: string }[] }) {
  const [turns, setTurns] = useState<Turn[]>([]);
  const [input, setInput] = useState("");
  const [modelId, setModelId] = useState(models[0]?.id ?? "");
  const [running, setRunning] = useState(false);
  const [copied, setCopied] = useState<number | null>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  const updateLast = (change: (turn: Turn) => Turn) =>
    setTurns((current) => [...current.slice(0, -1), change(current[current.length - 1])]);

  async function send(event: React.FormEvent) {
    event.preventDefault();
    const message = input.trim();
    if (!message || running) return;

    const history: Turn[] = [...turns, { role: "user", content: message }];
    setTurns([...history, { role: "assistant", content: "" }]);
    setInput("");
    setRunning(true);
    try {
      const { sources } = await streamText(
        "/api/chat",
        {
          modelId,
          messages: history.filter((t) => t.content).map((t) => ({ role: t.role, content: t.content })),
        },
        (text) => {
          updateLast((t) => ({ ...t, content: text }));
          endRef.current?.scrollIntoView({ block: "end" });
        },
      );
      updateLast((t) => ({ ...t, sources }));
    } catch (error) {
      updateLast((t) => ({ ...t, error: error instanceof Error ? error.message : "The chat failed." }));
    } finally {
      setRunning(false);
    }
  }

  async function copy(index: number) {
    await navigator.clipboard.writeText(turns[index].content);
    setCopied(index);
    setTimeout(() => setCopied(null), 1500);
  }

  return (
    <div className="app-fill card flex flex-col p-0">
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-slate-200 px-4 py-2.5">
        <h1 className="mr-auto text-lg font-semibold text-brand">Chat</h1>
        {models.length > 1 && (
          <select
            aria-label="Model"
            className="input w-auto py-1.5"
            value={modelId}
            onChange={(e) => setModelId(e.target.value)}
          >
            {models.map((m) => (
              <option key={m.id} value={m.id}>
                {m.label}
              </option>
            ))}
          </select>
        )}
        <button
          type="button"
          className="btn-secondary"
          onClick={() => setTurns([])}
          disabled={running || turns.length === 0}
        >
          New chat
        </button>
      </div>

      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4" aria-live="polite">
        {turns.length === 0 && (
          <div className="mx-auto flex h-full max-w-xl flex-col items-center justify-center gap-4 text-center">
            <p className="text-sm text-slate-600">
              Ask the SAVI assistant anything about your outreach. It knows SAVI&apos;s voice and
              the documents in the knowledge base.
            </p>
            <div className="grid w-full gap-2 sm:grid-cols-2">
              {STARTERS.map((starter) => (
                <button
                  key={starter}
                  type="button"
                  className="btn-secondary h-full justify-start py-2 text-left"
                  onClick={() => {
                    setInput(starter);
                    inputRef.current?.focus();
                  }}
                >
                  {starter}
                </button>
              ))}
            </div>
          </div>
        )}
        {turns.map((turn, index) =>
          turn.role === "user" ? (
            <div key={index} className="flex justify-end">
              <p className="max-w-[85%] whitespace-pre-wrap rounded-2xl rounded-br-md bg-brand-solid px-4 py-2 text-sm text-white">
                {turn.content}
              </p>
            </div>
          ) : (
            <div key={index} className="max-w-[90%] space-y-1">
              {turn.content && (
                <p className="whitespace-pre-wrap rounded-2xl rounded-bl-md bg-slate-100 px-4 py-2 text-sm leading-relaxed text-slate-900">
                  {turn.content}
                </p>
              )}
              {!turn.content && !turn.error && <p className="text-sm text-slate-500">Thinking…</p>}
              {turn.error && (
                <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">
                  {turn.error}
                </p>
              )}
              {turn.content && !(running && index === turns.length - 1) && (
                <p className="flex flex-wrap items-center gap-3 px-1 text-xs text-slate-500">
                  <button type="button" className="cursor-pointer underline" onClick={() => copy(index)}>
                    {copied === index ? "Copied" : "Copy"}
                  </button>
                  {turn.sources && turn.sources.length > 0 && <span>Drew on: {turn.sources.join(", ")}</span>}
                </p>
              )}
            </div>
          ),
        )}
        <div ref={endRef} />
      </div>

      <form onSubmit={send} className="flex shrink-0 gap-2 border-t border-slate-200 p-3">
        <textarea
          ref={inputRef}
          aria-label="Message"
          className="input max-h-40 min-h-11 flex-1 resize-none"
          rows={1}
          placeholder="Message the SAVI assistant"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              e.currentTarget.form?.requestSubmit();
            }
          }}
        />
        <button className="btn shrink-0" disabled={running || !input.trim()}>
          {running ? "Replying…" : "Send"}
        </button>
      </form>
    </div>
  );
}
