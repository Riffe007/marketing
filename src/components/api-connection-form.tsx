import { saveCustomApi } from "@/app/(app)/platform-actions";
import { AUTH_TYPES, type CustomApi } from "@/lib/custom-apis";

/** The address and sign-in details of an API connection. */
export function ApiConnectionForm({
  api,
  hasSecret,
  isAdmin = true,
}: {
  api?: CustomApi;
  hasSecret?: boolean;
  /** Only admins switch a connection on and off; anyone else's changes go back for approval. */
  isAdmin?: boolean;
}) {
  return (
    <form action={saveCustomApi} className="card space-y-4">
      {api && <input type="hidden" name="id" value={api.id} />}
      <h2 className="font-semibold text-brand">Connection</h2>
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label className="label" htmlFor="name">
            Name
          </label>
          <input
            id="name"
            name="name"
            className="input"
            maxLength={60}
            placeholder="e.g. Volunteer scheduling"
            defaultValue={api?.name}
            required
          />
        </div>
        <div>
          <label className="label" htmlFor="base_url">
            Web address of the API
          </label>
          <input
            id="base_url"
            name="base_url"
            className="input font-mono"
            placeholder="https://api.example.com/v1"
            defaultValue={api?.base_url}
            required
          />
        </div>
      </div>
      <div>
        <label className="label" htmlFor="description">
          What is this app for?
        </label>
        <input
          id="description"
          name="description"
          className="input"
          maxLength={300}
          placeholder="e.g. Where SAVI keeps volunteer shifts and sign-ups"
          defaultValue={api?.description ?? ""}
        />
      </div>
      <div className="grid gap-4 sm:grid-cols-3">
        <div>
          <label className="label" htmlFor="auth_type">
            How it signs in
          </label>
          <select id="auth_type" name="auth_type" className="input" defaultValue={api?.auth_type ?? "bearer"}>
            {AUTH_TYPES.map((a) => (
              <option key={a.id} value={a.id}>
                {a.label}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="label" htmlFor="secret">
            Key, token or user:password
          </label>
          <input
            id="secret"
            name="secret"
            type="password"
            autoComplete="off"
            className="input font-mono"
            placeholder={hasSecret ? "Saved. Leave blank to keep it." : ""}
          />
        </div>
        <div>
          <label className="label" htmlFor="auth_header">
            Header name <span className="font-normal text-slate-400">(named header only)</span>
          </label>
          <input
            id="auth_header"
            name="auth_header"
            className="input font-mono"
            placeholder="X-API-Key"
            defaultValue={api?.auth_header ?? ""}
          />
        </div>
      </div>
      <p className="hint">The key is stored encrypted and is never shown again or sent to the AI model.</p>
      {api && isAdmin && (
        <label className="flex items-center gap-2 text-sm text-slate-700">
          <input type="checkbox" name="enabled" defaultChecked={api.enabled} className="accent-brand" />
          Turned on (agents can use it)
        </label>
      )}
      <button className="btn">{api ? "Save connection" : isAdmin ? "Add connection" : "Save and send for approval"}</button>
    </form>
  );
}
