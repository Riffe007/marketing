"use client";

import { useState } from "react";
import { copyInviteLink } from "@/app/(app)/user-actions";

/** Makes a fresh private sign-up link and copies it, for sending yourself. Earlier links stop working. */
export function CopyInviteLink({ email }: { email: string }) {
  const [state, setState] = useState<{ busy?: boolean; link?: string; error?: string; copied?: boolean }>({});

  async function copy() {
    setState({ busy: true });
    const result = await copyInviteLink(email);
    if (!result.link) return setState({ error: result.error ?? "Could not make a link." });
    const copied = await navigator.clipboard.writeText(result.link).then(
      () => true,
      () => false,
    );
    setState({ link: result.link, copied });
  }

  return (
    <div className="w-full">
      <button type="button" className="btn-secondary !py-1 !text-xs" onClick={copy} disabled={state.busy}>
        {state.busy ? "Making link…" : "Copy link"}
      </button>
      {state.link && (
        <p className="mt-1 text-xs text-slate-600">
          {state.copied ? "Copied. " : ""}Send this to {email} yourself (it replaces any earlier link):
          <code className="mt-1 block break-all rounded bg-slate-100 px-2 py-1">{state.link}</code>
        </p>
      )}
      {state.error && (
        <p role="alert" className="mt-1 text-xs text-red-700">
          {state.error}
        </p>
      )}
    </div>
  );
}
