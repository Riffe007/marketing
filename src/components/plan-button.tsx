"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

export function PlanButton({ campaignId, hasPieces }: { campaignId: string; hasPieces: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  async function plan() {
    setBusy(true);
    setMessage(null);
    try {
      const res = await fetch(`/api/campaigns/${campaignId}/plan`, { method: "POST" });
      const data = await res.json().catch(() => null);
      if (!res.ok) throw new Error(data?.error ?? `Planning failed (${res.status}).`);
      setMessage({ ok: true, text: `${data.created} draft pieces added below. Review and edit them, then send them for approval.` });
      router.refresh();
    } catch (error) {
      setMessage({ ok: false, text: error instanceof Error ? error.message : "Planning failed." });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-2">
      <button type="button" className="btn" onClick={plan} disabled={busy}>
        {busy ? "Planning and writing… about a minute" : hasPieces ? "Plan more pieces with AI" : "Plan this campaign with AI"}
      </button>
      {message && (
        <p
          role={message.ok ? "status" : "alert"}
          className={`rounded-md px-3 py-2 text-sm ${message.ok ? "bg-emerald-50 text-emerald-800" : "bg-red-50 text-red-700"}`}
        >
          {message.text}
        </p>
      )}
    </div>
  );
}
