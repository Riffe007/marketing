"use client";

import { useState } from "react";

/** A value to paste somewhere else, with a button that copies it. */
export function CopyText({ label, value }: { label: string; value: string }) {
  const [state, setState] = useState<"" | "copied" | "failed">("");
  return (
    <span className="flex flex-wrap items-center gap-2">
      <code className="select-all break-all rounded bg-slate-100 px-2 py-1 text-xs">{value}</code>
      <button
        type="button"
        className="btn-secondary !py-1 !text-xs"
        aria-label={`Copy ${label}`}
        onClick={() => navigator.clipboard.writeText(value).then(() => setState("copied"), () => setState("failed"))}
      >
        {state === "copied" ? "Copied" : "Copy"}
      </button>
      {state === "failed" && <span className="text-xs text-slate-600">Select the text and copy it yourself.</span>}
    </span>
  );
}
