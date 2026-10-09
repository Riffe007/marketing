"use client";

import { useState } from "react";
import { createAutomationKey } from "@/app/(app)/automation-actions";

/** Shows how a connected tool starts an automation, and creates the key for it. */
export function AutomationKey({ id, url }: { id: string; url: string }) {
  const [key, setKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function create() {
    if (!window.confirm("Create a new key? A tool using the old key will stop working until it is updated.")) return;
    setBusy(true);
    const result = await createAutomationKey(id);
    setBusy(false);
    setKey(result.key ?? null);
    setError(result.error ?? null);
  }

  return (
    <div className="mt-2 min-w-0 space-y-2 text-xs text-slate-600">
      <p>
        Have the tool POST to <code className="break-all rounded bg-slate-100 px-1">{url}</code> with the key below. Any
        text it sends, such as <code>{`{"event": "Resume workshop"}`}</code>, can be used in the campaign as{" "}
        <code>{"{event}"}</code>.
      </p>
      <button type="button" className="btn-secondary !py-1 !text-xs" onClick={create} disabled={busy}>
        {busy ? "Creating…" : "Create a key"}
      </button>
      {error && (
        <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-red-700">
          {error}
        </p>
      )}
      {key && (
        <p className="rounded-md bg-amber-50 px-3 py-2 text-amber-900">
          Copy this key now; it will not be shown again:
          <code className="mt-1 block break-all font-mono">{key}</code>
        </p>
      )}
    </div>
  );
}
