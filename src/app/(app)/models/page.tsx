import { Notice } from "@/components/notice";
import { requireProfile } from "@/lib/auth";
import Link from "next/link";
import { MODEL_KINDS, ROLE_GROUPS, accessSummary, listModels, listProvidersWithStatus } from "@/lib/models";
import { ROLES, can } from "@/lib/policy";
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
  const [allProviders, allModels, people] = await Promise.all([
    listProvidersWithStatus(supabase),
    listModels(supabase),
    isAdmin
      ? supabase.from("profiles").select("id, full_name, email, ai_key_mode").eq("active", true).order("full_name")
      : Promise.resolve({ data: [] as { id: string; full_name: string | null; email: string; ai_key_mode: string }[] }),
  ]);
  const individuals = (people.data ?? []).filter((p) => p.ai_key_mode === "individual");
  // Shared accounts are managed here; personal ones only listed, so an admin can remove them.
  const providers = allProviders.filter((p) => !p.owner_id);
  const personal = allProviders.filter((p) => p.owner_id);
  const models = allModels.filter((m) => !m.llm_providers.owner_id);
  const names = new Map((people.data ?? []).map((p) => [p.id, p.full_name || p.email]));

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
            <h2 className="font-semibold text-brand">Shared AI accounts</h2>
            <p className="mt-1 text-sm text-slate-600">
              Paid for by SAVI. Open to everyone unless you limit one to some roles or people.
            </p>
            <ul className="mt-3 divide-y divide-slate-200">
              {providers.map((provider) => {
                const status = KEY_STATUS[provider.keySource];
                return (
                  <li key={provider.id} className="space-y-3 py-4 first:pt-0 last:pb-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="font-medium text-slate-900">{provider.name}</p>
                      <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${status.className}`}>
                        {status.text}
                      </span>
                      {provider.base_url && (
                        <span className="font-mono text-xs text-slate-500">
                          {new URL(provider.base_url).hostname}
                        </span>
                      )}
                      <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-700">
                        {accessSummary(provider, names)}
                      </span>
                    </div>
                    {isAdmin && (
                      <form action={updateProvider} className="flex flex-wrap items-center gap-2">
                        <input type="hidden" name="id" value={provider.id} />
                        <input
                          name="api_key"
                          type="password"
                          autoComplete="off"
                          aria-label={`API key for ${provider.name}`}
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
                          Remove account
                        </button>
                      </form>
                    )}
                    {isAdmin && <AccessForm provider={provider} people={people.data ?? []} />}
                  </li>
                );
              })}
              {providers.length === 0 && (
                <li className="py-3 text-sm text-slate-500">No AI accounts yet.</li>
              )}
            </ul>
          </section>

          {isAdmin && (
            <section className="card">
              <h2 className="font-semibold text-brand">People on their own key</h2>
              <p className="mt-1 text-sm text-slate-600">
                Everyone uses the shared accounts above unless an admin moves them to their own key on the{" "}
                <Link href="/users" className="underline">
                  People
                </Link>{" "}
                screen. They then add their own key on their profile, use only that, and are billed for it.
                You can remove their accounts here, but not read or change them.
              </p>
              {individuals.length === 0 ? (
                <p className="mt-3 text-sm text-slate-500">Nobody is on their own key.</p>
              ) : (
                <ul className="mt-3 flex flex-wrap gap-2 text-sm">
                  {individuals.map((person) => {
                    const hasKey = personal.some((p) => p.owner_id === person.id && p.keySource === "hub");
                    return (
                      <li key={person.id} className="rounded-full bg-slate-100 px-2.5 py-0.5 text-slate-700">
                        {person.full_name || person.email}
                        <span className={hasKey ? "text-emerald-700" : "text-amber-700"}>
                          {hasKey ? " · key added" : " · no key yet, so their AI requests stop"}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              )}
              {personal.length > 0 && (
                <ul className="mt-3 divide-y divide-slate-200">
                  {personal.map((provider) => (
                    <li key={provider.id} className="flex flex-wrap items-center gap-3 py-3">
                      <div className="min-w-0 flex-1">
                        <p className="font-medium text-slate-900">{provider.name}</p>
                        <p className="text-xs text-slate-500">
                          {names.get(provider.owner_id ?? "") ?? "A former member"} ·{" "}
                          {allModels.filter((m) => m.provider_id === provider.id).length} model(s)
                          {!individuals.some((p) => p.id === provider.owner_id) && " · not in use: they are on shared accounts"}
                        </p>
                      </div>
                      <form action={updateProvider}>
                        <input type="hidden" name="id" value={provider.id} />
                        <button className="btn-danger" name="intent" value="delete">
                          Remove
                        </button>
                      </form>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          )}

          <section className="card">
            <h2 className="font-semibold text-brand">Models</h2>
            {models.length === 0 ? (
              <p className="mt-3 text-sm text-slate-500">No models yet. Add one below.</p>
            ) : (
              <ul className="mt-3 divide-y divide-slate-200">
                {models.map((model) => (
                  <li key={model.id} className="flex flex-wrap items-center gap-3 py-3">
                    <div className="min-w-0 flex-1">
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
                        <span className="font-mono">{model.model_id}</span> · {model.llm_providers.name}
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
                    Account
                  </label>
                  <select id="provider_id" name="provider_id" className="input">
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
                  <select id="kind" name="kind" className="input">
                    {MODEL_KINDS.map((k) => (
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

/** Who may use a shared account: everyone, or chosen roles and people (admins always may). */
function AccessForm({
  provider,
  people,
}: {
  provider: { id: string; name: string; allowed_roles: string[]; allowed_users: string[] };
  people: { id: string; full_name: string | null; email: string }[];
}) {
  const limited = provider.allowed_roles.length > 0 || provider.allowed_users.length > 0;
  return (
    <details className="rounded-md border border-slate-200 px-3 py-2">
      <summary className="cursor-pointer text-sm font-medium text-slate-700">Who can use it</summary>
      <form action={updateProvider} className="mt-3 space-y-3">
        <input type="hidden" name="id" value={provider.id} />
        <fieldset className="space-y-1 text-sm">
          <legend className="sr-only">Access</legend>
          <label className="flex items-center gap-2">
            <input type="radio" name="access" value="everyone" defaultChecked={!limited} /> Everyone
          </label>
          <label className="flex items-center gap-2">
            <input type="radio" name="access" value="limited" defaultChecked={limited} /> Only the roles and
            people ticked below (admins always can)
          </label>
        </fieldset>
        <fieldset>
          <legend className="label">Roles</legend>
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
            {ROLES.filter((r) => r !== "admin").map((role) => (
              <label key={role} className="flex items-center gap-2">
                <input type="checkbox" name="roles" value={role} defaultChecked={provider.allowed_roles.includes(role)} />
                {ROLE_GROUPS[role]}
              </label>
            ))}
          </div>
        </fieldset>
        {people.length > 0 && (
          <fieldset>
            <legend className="label">People</legend>
            <div className="grid max-h-48 gap-1 overflow-y-auto text-sm sm:grid-cols-2">
              {people.map((person) => (
                <label key={person.id} className="flex min-w-0 items-center gap-2">
                  <input
                    type="checkbox"
                    name="users"
                    value={person.id}
                    defaultChecked={provider.allowed_users.includes(person.id)}
                  />
                  <span className="truncate">{person.full_name || person.email}</span>
                </label>
              ))}
            </div>
          </fieldset>
        )}
        <button className="btn-secondary" name="intent" value="access">
          Save who can use {provider.name}
        </button>
      </form>
    </details>
  );
}
