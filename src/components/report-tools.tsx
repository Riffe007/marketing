"use client";

import { useState } from "react";
import { createMetricsKey } from "@/app/(app)/report-actions";
import { streamText } from "@/lib/stream-client";

/** "What did we learn?": the AI's reading of the report currently on screen. */
export function Insights({ filter }: { filter: Record<string, string | undefined> }) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run() {
    setBusy(true);
    setError(null);
    setText("");
    try {
      await streamText("/api/reports/insights", filter, setText);
    } catch (err) {
      setError(err instanceof Error ? err.message : "The analysis failed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="font-semibold text-brand">What did we learn?</h2>
          <p className="text-sm text-slate-600">An AI reading of the results above, with suggestions for next time.</p>
        </div>
        <button type="button" className="btn print:hidden" onClick={run} disabled={busy}>
          {busy ? "Analysing…" : text ? "Analyse again" : "Analyse these results"}
        </button>
      </div>
      {error && (
        <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">
          {error}
        </p>
      )}
      {text && (
        <>
          <p className="whitespace-pre-wrap text-sm leading-relaxed text-slate-900">{text}</p>
          <p className="text-xs text-slate-500">
            Written by AI from the numbers on this page. Treat it as a starting point and check it against what you know.
          </p>
        </>
      )}
    </section>
  );
}

export function PrintButton() {
  return (
    <button type="button" className="btn-secondary print:hidden" onClick={() => window.print()}>
      Print or save as PDF
    </button>
  );
}

/** Admin tool: shows how another tool can send results in, and creates the key for it. */
export function DataLink({ origin }: { origin: string }) {
  const [key, setKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function create() {
    if (!window.confirm("Create a new key? Any tool using the old key will stop working until it is updated.")) return;
    setBusy(true);
    const result = await createMetricsKey();
    setBusy(false);
    setKey(result.key ?? null);
    setError(result.error ?? null);
  }

  return (
    <div className="min-w-0 space-y-2 text-sm text-slate-700">
      <p>
        Tools such as Zapier, Make or your email platform can send results in automatically. Have them POST to{" "}
        <code className="break-all rounded bg-slate-100 px-1">{origin}/api/metrics</code> with the piece&apos;s id (the scheduler
        includes it when it sends a piece out) and whichever numbers they have.
      </p>
      <pre className="overflow-x-auto rounded-md bg-black/40 p-3 text-xs text-slate-800">
        {`Authorization: Bearer <key>\n{ "content_id": "…", "delivered": 1200, "opens": 410, "clicks": 52 }`}
      </pre>
      <button type="button" className="btn-secondary" onClick={create} disabled={busy}>
        {busy ? "Creating…" : "Create a new key"}
      </button>
      {error && (
        <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-red-700">
          {error}
        </p>
      )}
      {key && (
        <p className="rounded-md bg-amber-50 px-3 py-2 text-amber-900">
          Copy this key now; it will not be shown again:
          <code className="mt-1 block break-all font-mono text-xs">{key}</code>
        </p>
      )}
    </div>
  );
}
