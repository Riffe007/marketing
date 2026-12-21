"use client";

import { useState } from "react";
import { PERSONAL_PRESETS, PROVIDER_PRESETS } from "@/lib/provider-presets";
import { addProvider } from "../platform-actions";

const KINDS = [
  { id: "chat", label: "Writing and chat" },
  { id: "image", label: "Images" },
  { id: "video", label: "Video" },
];

/**
 * "Add an AI account": pick the company, name it, paste the key, and name a first model.
 * Admins add shared accounts (several per company are fine, such as one per team); with
 * `personal`, a person adds their own key for their own use.
 */
export function ProviderForm({
  action = addProvider,
  personal = false,
}: {
  action?: (formData: FormData) => void | Promise<void>;
  personal?: boolean;
}) {
  const presets = personal ? PERSONAL_PRESETS : PROVIDER_PRESETS;
  const [presetId, setPresetId] = useState<string>("openai");
  const preset = presets.find((p) => p.id === presetId) ?? presets[0];
  const custom = preset.id === "custom";
  const kinds = preset.id === "anthropic" ? KINDS.slice(0, 1) : KINDS;
  const field = (name: string) => (personal ? `my_${name}` : name);

  return (
    <form action={action} className="card h-fit space-y-4">
      <div>
        <h2 className="font-semibold text-brand">{personal ? "Add your own AI key" : "Add an AI account"}</h2>
        <p className="mt-1 text-sm text-slate-600">
          {personal
            ? "Use your own account with an AI company. Only you can use it, and it is billed to you."
            : "Connect an AI company's account by pasting its key. Add the same company twice to keep, say, two teams on separate accounts."}
        </p>
      </div>
      <div>
        <label className="label" htmlFor={field("preset")}>
          Company
        </label>
        <select
          id={field("preset")}
          name="preset"
          className="input"
          value={presetId}
          onChange={(e) => setPresetId(e.target.value)}
        >
          {presets.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
      </div>
      <div>
        <label className="label" htmlFor={field("name")}>
          Name {!custom && <span className="font-normal text-slate-400">(optional)</span>}
        </label>
        <input
          id={field("name")}
          name="name"
          className="input"
          placeholder={custom ? "e.g. Our hosted model" : personal ? `${preset.name} (mine)` : `e.g. ${preset.name} – Events team`}
          required={custom}
        />
      </div>
      {custom ? (
        <div>
          <label className="label" htmlFor="base_url">
            Base URL
          </label>
          <input id="base_url" name="base_url" className="input font-mono" placeholder="https://…/v1" required />
        </div>
      ) : (
        <input type="hidden" name="base_url" value={preset.baseUrl} />
      )}
      <div>
        <label className="label" htmlFor={field("api_key")}>
          API key
        </label>
        <input
          id={field("api_key")}
          name="api_key"
          type="password"
          autoComplete="off"
          className="input font-mono"
          required={personal}
        />
        <p className="hint">{preset.keyHelp} It is stored encrypted and never shown again.</p>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label className="label" htmlFor={field("model_id")}>
            {personal ? "Model" : "First model"}{" "}
            {!personal && <span className="font-normal text-slate-400">(optional)</span>}
          </label>
          <input
            id={field("model_id")}
            name="model_id"
            className="input font-mono"
            placeholder={preset.example || "the provider's model name"}
            required={personal}
          />
        </div>
        <div>
          <label className="label" htmlFor={field("kind")}>
            Used for
          </label>
          <select id={field("kind")} name="kind" className="input">
            {kinds.map((k) => (
              <option key={k.id} value={k.id}>
                {k.label}
              </option>
            ))}
          </select>
        </div>
      </div>
      <p className="hint">The model&apos;s ID exactly as the company names it. You can add more later.</p>
      <button className="btn">{personal ? "Check the key and add it" : "Add account"}</button>
    </form>
  );
}
