import { Notice } from "@/components/notice";
import { requireProfile } from "@/lib/auth";
import { VIDEO_ENABLED } from "@/lib/media";
import { MODEL_KINDS, listModels, listProvidersWithStatus } from "@/lib/models";
import { can } from "@/lib/policy";
import { SECRETS_SETUP_MESSAGE, secretsAvailable } from "@/lib/secrets";
import { addModel, updateModel, updateProvider } from "../platform-actions";
import { ProviderForm } from "./model-form";

const KEY_STATUS = {
  hub: { text: "Key saved", className: "bg-emerald-100 text-emerald-800" },
  server: { text: "Using the server's key", className: "bg-emerald-100 text-emerald-800" },
  missing: { text: "No key yet", className: "bg-red-100 text-red-800" },
};

export default async function ModelsPage({ searchParams }: PageProps<"/models">) {
  const { supabase, profile } = await requireProfile();
  const { ok, error } = await searchParams;
  const isAdmin = can(profile, "models.manage");
  const [providers, models] = await Promise.all([
    listProvidersWithStatus(supabase),
    listModels(supabase),
  ]);
  // Two entries for the same company are numbered, so a model shows whose key it uses.
  const names = new Map(
    providers.map((p, i) => {
      const nth = providers.slice(0, i + 1).filter((other) => other.name === p.name).length;
      return [p.id, nth > 1 ? `${p.name} (${nth})` : p.name];
    }),
  );

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-brand">Models</h1>
        <p className="mt-1 max-w-2xl text-sm text-slate-600">
          The AI models advisors and agents can use. Connect a provider with its key, then list the
          models you want available.
        </p>
      </div>
      <Notice ok={ok} error={error} />
      {isAdmin && !secretsAvailable() && (
        <p className="rounded-md border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          {SECRETS_SETUP_MESSAGE}
        </p>
      )}

      <div className={`grid gap-6 ${isAdmin ? "lg:grid-cols-[minmax(0,1fr)_minmax(0,380px)]" : ""}`}>
        <div className="space-y-6">
          <section className="card">
            <h2 className="font-semibold text-brand">Providers</h2>
            <ul className="mt-3 divide-y divide-slate-200">
              {providers.map((provider) => {
                const status = KEY_STATUS[provider.keySource];
                return (
                  <li key={provider.id} className="space-y-3 py-4 first:pt-0 last:pb-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="font-medium text-slate-900">{names.get(provider.id)}</p>
                      <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${status.className}`}>
                        {status.text}
                      </span>
                      {provider.base_url && (
                        <span className="font-mono text-xs text-slate-500">
                          {new URL(provider.base_url).hostname}
                        </span>
                      )}
                    </div>
                    {isAdmin && (
                      <form action={updateProvider} className="flex flex-wrap items-center gap-2">
                        <input type="hidden" name="id" value={provider.id} />
                        <input
                          name="api_key"
                          type="password"
                          autoComplete="off"
                          aria-label={`API key for ${names.get(provider.id)}`}
                          className="input max-w-xs font-mono"
                          placeholder={provider.keySource === "hub" ? "Paste a new key to replace it" : "Paste the API key"}
                        />
                        <button className="btn" name="intent" value="save-key">
                          Save key
                        </button>
                        <button className="btn-secondary" name="intent" value="test">
                          Test
                        </button>
                        {provider.keySource === "hub" && (
                          <button className="btn-secondary" name="intent" value="remove-key">
                            Remove key
                          </button>
                        )}
                        <button className="btn-danger ml-auto" name="intent" value="delete">
                          Remove provider
                        </button>
                      </form>
                    )}
                  </li>
                );
              })}
              {providers.length === 0 && (
                <li className="py-3 text-sm text-slate-500">No providers yet.</li>
              )}
            </ul>
          </section>

          <section className="card">
            <h2 className="font-semibold text-brand">Models</h2>
            {models.length === 0 ? (
              <p className="mt-3 text-sm text-slate-500">No models yet. Add one below.</p>
            ) : (
              <ul className="mt-3 divide-y divide-slate-200">
                {models.map((model) => (
                  <li key={model.id} className="flex flex-wrap items-center gap-3 py-3">
                    <div className="min-w-48 flex-1">
                      <p className="font-medium text-slate-900">
                        {model.label}
                        {model.is_default && (
                          <span className="ml-2 rounded bg-brand-solid px-1.5 py-0.5 text-xs font-medium text-white">
                            Default
                          </span>
                        )}
                        {!model.enabled && (
                          <span className="ml-2 rounded bg-slate-200 px-1.5 py-0.5 text-xs font-medium text-slate-600">
                            Off
                          </span>
                        )}
                      </p>
                      <p className="truncate text-xs text-slate-500">
                        {MODEL_KINDS.find((k) => k.id === model.kind)?.label} ·{" "}
                        <span className="font-mono">{model.model_id}</span> · {names.get(model.provider_id)}
                      </p>
                    </div>
                    {isAdmin && !model.is_default && (
                      <form action={updateModel} className="flex flex-wrap gap-2">
                        <input type="hidden" name="id" value={model.id} />
                        {model.kind === "chat" && (
                          <button className="btn-secondary" name="intent" value="default">
                            Make default
                          </button>
                        )}
                        <button
                          className="btn-secondary"
                          name="intent"
                          value={model.enabled ? "disable" : "enable"}
                        >
                          {model.enabled ? "Turn off" : "Turn on"}
                        </button>
                        <button className="btn-danger" name="intent" value="delete">
                          Remove
                        </button>
                      </form>
                    )}
                  </li>
                ))}
              </ul>
            )}

            {isAdmin && providers.length > 0 && (
              <form action={addModel} className="mt-4 grid gap-3 border-t border-slate-200 pt-4 sm:grid-cols-2 sm:items-end xl:grid-cols-[1fr_1fr_1fr_1fr_auto]">
                <div>
                  <label className="label" htmlFor="provider_id">
                    Provider
                  </label>
                  <select id="provider_id" name="provider_id" className="input">
                    {providers.map((p) => (
                      <option key={p.id} value={p.id}>
                        {names.get(p.id)}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="label" htmlFor="kind">
                    Used for
                  </label>
                  <select id="kind" name="kind" className="input">
                    {MODEL_KINDS.filter((k) => VIDEO_ENABLED || k.id !== "video").map((k) => (
                      <option key={k.id} value={k.id}>
                        {k.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="label" htmlFor="new_model_id">
                    Model ID
                  </label>
                  <input id="new_model_id" name="model_id" className="input font-mono" required />
                </div>
                <div>
                  <label className="label" htmlFor="new_label">
                    Name shown to advisors
                  </label>
                  <input id="new_label" name="label" className="input" />
                </div>
                <button className="btn">Add model</button>
              </form>
            )}
          </section>
        </div>

        {isAdmin && <ProviderForm />}
      </div>
    </div>
  );
}
