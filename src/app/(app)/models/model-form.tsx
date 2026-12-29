"use client";

import { SecretInput } from "@/components/secret-input";
import { useEffect, useState } from "react";
import { PROVIDER_PRESETS, canMake } from "@/lib/provider-presets";
import { addModel, addProvider, availableModels } from "../platform-actions";

/** "Add an AI company": pick who it is and paste the key. The right models come with it. */
export function ProviderForm({ existing }: { existing: string[] }) {
  const offered = PROVIDER_PRESETS.filter((p) => p.id === "custom" || !existing.includes(p.id));
  const [presetId, setPresetId] = useState<string>(offered[0].id);
  const preset = offered.find((p) => p.id === presetId) ?? offered[0];
  const custom = preset.id === "custom";

  return (
    <form action={addProvider} className="card h-fit space-y-4">
      <div>
        <h2 className="font-semibold text-brand">Add an AI company</h2>
        <p className="mt-1 text-sm text-slate-600">Pick one and paste its key. The hub checks the key and adds the right models.</p>
      </div>
      <div>
        <label className="label" htmlFor="preset">
          Company
        </label>
        <select id="preset" name="preset" className="input" value={preset.id} onChange={(e) => setPresetId(e.target.value)}>
          {offered.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
        <p className="hint">{preset.keyHelp}</p>
      </div>
      {custom && (
        <>
          <div>
            <label className="label" htmlFor="name">
              Name
            </label>
            <input id="name" name="name" className="input" placeholder="e.g. Our hosted model" required />
          </div>
          <div>
            <label className="label" htmlFor="base_url">
              Base URL
            </label>
            <input id="base_url" name="base_url" className="input font-mono" placeholder="https://…/v1" required />
          </div>
        </>
      )}
      <div>
        <label className="label" htmlFor="api_key">
          API key
        </label>
        <SecretInput id="api_key" name="api_key" className="font-mono" required />
        <p className="hint">
          {preset.keyUrl && (
            <>
              <a className="underline" href={preset.keyUrl} target="_blank" rel="noreferrer">
                Create a key
              </a>
              , then copy it here.{" "}
            </>
          )}
          It is stored encrypted and never shown again.
        </p>
      </div>
      {preset.recommended.length > 0 && <p className="text-sm text-slate-600">Adds: {preset.recommended.map((m) => m.label).join(", ")}.</p>}
      <button className="btn">Add and check</button>
    </form>
  );
}

const USES = [
  { id: "chat", label: "Writing and chat" },
  { id: "image", label: "Images" },
  { id: "video", label: "Video" },
] as const;

/** Adds another model, chosen from the company's own up-to-date list. */
export function ModelForm({ providers }: { providers: { id: string; name: string; preset: string }[] }) {
  const [providerId, setProviderId] = useState(providers[0].id);
  const [kind, setKind] = useState<(typeof USES)[number]["id"]>("chat");
  const [found, setFound] = useState<{ for: string; models: { id: string; name: string }[]; error?: string } | null>(null);
  const [typing, setTyping] = useState(false);
  const preset = providers.find((p) => p.id === providerId)?.preset ?? "custom";
  const uses = USES.filter((u) => canMake(preset, u.id));
  const use = uses.some((u) => u.id === kind) ? kind : "chat";
  const wanted = `${providerId}:${use}`;

  useEffect(() => {
    let current = true;
    void availableModels(providerId, use)
      .catch(() => ({ models: [], error: "The list could not be loaded. Type the model's ID instead." }))
      .then((result) => {
        if (current) setFound({ for: wanted, ...result });
      });
    return () => {
      current = false;
    };
  }, [providerId, use, wanted]);

  const list = found?.for === wanted ? found : null;
  const type = typing || Boolean(list && !list.models.length);
  return (
    <form action={addModel} className="mt-4 space-y-3 border-t border-slate-200 pt-4">
      <h3 className="text-sm font-semibold text-slate-900">Add another model</h3>
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label className="label" htmlFor="provider_id">
            Company
          </label>
          <select id="provider_id" name="provider_id" className="input" value={providerId} onChange={(e) => setProviderId(e.target.value)}>
            {providers.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="label" htmlFor="kind">
            Used for
          </label>
          <select id="kind" name="kind" className="input" value={use} onChange={(e) => setKind(e.target.value as typeof kind)}>
            {uses.map((u) => (
              <option key={u.id} value={u.id}>
                {u.label}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="label" htmlFor="new_model_id">
            Model
          </label>
          {type ? (
            <input id="new_model_id" name="model_id" className="input font-mono" placeholder="The model's ID" required />
          ) : (
            <select id="new_model_id" name="model_id" className="input" required disabled={!list} key={wanted}>
              {!list && <option value="">Loading the list…</option>}
              {list?.models.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </select>
          )}
          {list?.error && <p className="hint">{list.error}</p>}
          {Boolean(list?.models.length) && (
            <button type="button" className="hint underline" onClick={() => setTyping(!typing)}>
              {typing ? "Choose from the list" : "Not in the list? Type its ID"}
            </button>
          )}
        </div>
        <div>
          <label className="label" htmlFor="new_label">
            Name shown in the hub <span className="font-normal text-slate-400">(optional)</span>
          </label>
          <input id="new_label" name="label" className="input" />
        </div>
      </div>
      <button className="btn">Add model</button>
    </form>
  );
}
