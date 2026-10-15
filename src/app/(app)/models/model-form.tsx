"use client";

import { useState } from "react";
import { PROVIDER_PRESETS } from "@/lib/provider-presets";
import { addProvider } from "../platform-actions";

/** "Add an AI provider": pick who it is, paste the key, optionally name a first model. */
export function ProviderForm() {
  const [presetId, setPresetId] = useState<string>("openai");
  const preset = PROVIDER_PRESETS.find((p) => p.id === presetId) ?? PROVIDER_PRESETS[0];
  const custom = preset.id === "custom";

  return (
    <form action={addProvider} className="card h-fit space-y-4">
      <div>
        <h2 className="font-semibold text-brand">Add an AI provider</h2>
        <p className="mt-1 text-sm text-slate-600">
          Connect another AI company&apos;s account by pasting its key.
        </p>
      </div>
      <div>
        <label className="label" htmlFor="preset">
          Provider
        </label>
        <select
          id="preset"
          name="preset"
          className="input"
          value={presetId}
          onChange={(e) => setPresetId(e.target.value)}
        >
          {PROVIDER_PRESETS.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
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
            <input
              id="base_url"
              name="base_url"
              className="input font-mono"
              placeholder="https://…/v1"
              required
            />
          </div>
        </>
      )}
      {!custom && <input type="hidden" name="base_url" value={preset.baseUrl} />}
      <div>
        <label className="label" htmlFor="api_key">
          API key
        </label>
        <input id="api_key" name="api_key" type="password" autoComplete="off" className="input font-mono" />
        <p className="hint">{preset.keyHelp} It is stored encrypted and never shown again.</p>
      </div>
      <div>
        <label className="label" htmlFor="model_id">
          First model <span className="font-normal text-slate-400">(optional)</span>
        </label>
        <input
          id="model_id"
          name="model_id"
          className="input font-mono"
          placeholder={preset.example || "the provider's model name"}
        />
        <p className="hint">The model&apos;s ID exactly as the provider names it. You can add more later.</p>
      </div>
      <button className="btn">Add provider</button>
    </form>
  );
}
