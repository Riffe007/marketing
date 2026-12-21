import { requireProfile } from "@/lib/auth";
import { MODEL_KINDS, listModels, listProvidersWithStatus } from "@/lib/models";
import { updateProfile } from "../actions";
import { ProviderForm } from "../models/model-form";
import {
  addPersonalModel,
  addPersonalProvider,
  removePersonalModel,
  updatePersonalProvider,
} from "../personal-ai-actions";

export default async function ProfilePage({ searchParams }: PageProps<"/profile">) {
  const { supabase, profile } = await requireProfile();
  const { saved, saved_ai, error, welcome } = await searchParams;
  const individual = profile.ai_key_mode === "individual";
  const [providers, models] = await Promise.all([listProvidersWithStatus(supabase), listModels(supabase)]);
  const mine = providers.filter((p) => p.owner_id === profile.id);
  const myModels = models.filter((m) => m.llm_providers.owner_id === profile.id);

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-brand">Your profile</h1>
        <p className="mt-1 text-sm text-slate-600">
          These details are used to write in your voice and sign emails for you.
        </p>
      </div>

      {welcome && (
        <p className="rounded-md bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
          Welcome. Fill in your details so drafts sound like you, then head to Create.
        </p>
      )}
      {(saved || typeof saved_ai === "string") && (
        <p role="status" className="rounded-md bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
          {typeof saved_ai === "string" ? saved_ai : "Profile saved."}
        </p>
      )}
      {typeof error === "string" && (
        <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">
          {error}
        </p>
      )}

      <form action={updateProfile} className="card space-y-4">
        <div>
          <label className="label" htmlFor="email">
            Email
          </label>
          <input id="email" className="input bg-slate-50" value={profile.email} readOnly />
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className="label" htmlFor="full_name">
              Full name
            </label>
            <input id="full_name" name="full_name" className="input" defaultValue={profile.full_name ?? ""} />
          </div>
          <div>
            <label className="label" htmlFor="title">
              Title
            </label>
            <input
              id="title"
              name="title"
              className="input"
              placeholder="e.g. Transition Advisor"
              defaultValue={profile.title ?? ""}
            />
          </div>
        </div>
        <div>
          <label className="label" htmlFor="bio">
            Background
          </label>
          <textarea
            id="bio"
            name="bio"
            className="input min-h-24"
            placeholder="A sentence or two: your service, who you work with, what you focus on."
            defaultValue={profile.bio ?? ""}
          />
        </div>
        <div>
          <label className="label" htmlFor="signoff">
            Email sign-off
          </label>
          <textarea
            id="signoff"
            name="signoff"
            className="input min-h-20"
            placeholder={"e.g. In service,\nJordan Lee\nTransition Advisor, SAVI"}
            defaultValue={profile.signoff ?? ""}
          />
        </div>
        <button className="btn">Save profile</button>
      </form>

      {(individual || mine.length > 0) && (
        <section id="ai-keys" className="space-y-4">
          <div>
            <h2 className="text-lg font-semibold text-brand">Your own AI key</h2>
            <p className="mt-1 text-sm text-slate-600">
              {individual
                ? mine.length
                  ? "An admin has set you up to use your own AI account instead of SAVI's. Your writing, chat, agents and media all use the key below, billed to you. Admins cannot see it."
                  : "An admin has set you up to use your own AI account instead of SAVI's. Add your key below: until you do, the AI features will not work for you."
                : "You are back on SAVI's shared AI accounts, so the accounts below are no longer used. You can remove them."}
            </p>
          </div>

          {mine.length > 0 && (
            <ul className="card divide-y divide-slate-200">
              {mine.map((provider) => (
                <li key={provider.id} className="space-y-3 py-4 first:pt-0 last:pb-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="font-medium text-slate-900">{provider.name}</p>
                    <span className="text-xs text-slate-500">
                      {provider.keySource === "hub" ? "Key saved" : "No key"}
                    </span>
                  </div>
                  <ul className="space-y-1 text-sm">
                    {myModels
                      .filter((m) => m.provider_id === provider.id)
                      .map((model) => (
                        <li key={model.id} className="flex items-center gap-2">
                          <span className="font-mono">{model.model_id}</span>
                          <span className="text-xs text-slate-500">
                            {MODEL_KINDS.find((k) => k.id === model.kind)?.label}
                          </span>
                          {individual && (
                            <form action={removePersonalModel} className="ml-auto">
                              <input type="hidden" name="model" value={model.id} />
                              <button className="text-xs text-slate-500 underline">Remove</button>
                            </form>
                          )}
                        </li>
                      ))}
                  </ul>
                  <form action={updatePersonalProvider} className="flex flex-wrap items-center gap-2">
                    <input type="hidden" name="id" value={provider.id} />
                    {individual && (
                      <>
                        <input
                          name="api_key"
                          type="password"
                          autoComplete="off"
                          aria-label={`New key for ${provider.name}`}
                          className="input max-w-xs font-mono"
                          placeholder="Paste a new key to replace it"
                        />
                        <button className="btn" name="intent" value="save-key">
                          Save key
                        </button>
                        <button className="btn-secondary" name="intent" value="test" formNoValidate>
                          Test
                        </button>
                      </>
                    )}
                    <button className="btn-danger ml-auto" name="intent" value="delete" formNoValidate>
                      Remove account
                    </button>
                  </form>
                  {individual && (
                    <form action={addPersonalModel} className="flex flex-wrap items-end gap-2">
                      <input type="hidden" name="id" value={provider.id} />
                      <input
                        name="model_id"
                        aria-label="Another model ID"
                        className="input max-w-xs font-mono"
                        placeholder="Another model ID"
                        required
                      />
                      <select name="kind" aria-label="Used for" className="input w-auto">
                        {MODEL_KINDS.filter((k) => provider.preset !== "anthropic" || k.id === "chat").map((k) => (
                          <option key={k.id} value={k.id}>
                            {k.label}
                          </option>
                        ))}
                      </select>
                      <button className="btn-secondary">Add model</button>
                    </form>
                  )}
                </li>
              ))}
            </ul>
          )}

          {individual && <ProviderForm action={addPersonalProvider} personal />}
        </section>
      )}
    </div>
  );
}
