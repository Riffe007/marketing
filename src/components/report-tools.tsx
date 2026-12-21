"use client";

import { useState } from "react";
import { createMetricsKey } from "@/app/(app)/report-actions";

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
        <code className="break-all rounded border border-slate-200 bg-slate-100 px-1 font-mono text-xs text-slate-800">{origin}/api/metrics</code> with the piece&apos;s id (the scheduler
        includes it when it sends a piece out) and whichever numbers they have.
      </p>
      <pre className="overflow-x-auto rounded-md border border-slate-200 bg-black/40 p-3 font-mono text-xs text-slate-800">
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
        <p className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-amber-900">
          Copy this key now; it will not be shown again:
          <code className="mt-1 block break-all font-mono text-xs">{key}</code>
        </p>
      )}
    </div>
  );
}
