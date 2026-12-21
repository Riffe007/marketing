"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Sparkles } from "lucide-react";
import { streamText } from "@/lib/stream-client";

/** Asks the AI to read the results in view, streams its answer in, then lists the saved copy. */
export function AnalysisPanel({
  filter,
  hasResults,
}: {
  filter: { from: string; to: string; campaign?: string; person?: string };
  hasResults: boolean;
}) {
  const router = useRouter();
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run() {
    setBusy(true);
    setError(null);
    setText("");
    try {
      await streamText("/api/reports/insights", filter, setText);
      // The server saves the analysis before the stream ends; show it in the history.
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "The analysis failed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-slate-500">
          {hasResults
            ? "An AI reading of the results in this period, with what to do next. Each analysis is saved for the team."
            : "Record results for posted pieces in this period, then ask for an analysis."}
        </p>
        <button type="button" className="btn" onClick={run} disabled={busy || !hasResults}>
          <Sparkles className="size-4" aria-hidden />
          {busy ? "Analysing…" : text ? "Analyse again" : "Analyse these results"}
        </button>
      </div>
      {error && (
        <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">
          {error}
        </p>
      )}
      {text && (
        <div aria-live="polite" className="space-y-2">
          <p className="whitespace-pre-wrap text-sm leading-relaxed text-slate-700">{text}</p>
          <p className="text-xs text-slate-500">
            Written by AI from the recorded numbers. Treat it as a starting point and check it against what you know.
          </p>
        </div>
      )}
    </div>
  );
}
