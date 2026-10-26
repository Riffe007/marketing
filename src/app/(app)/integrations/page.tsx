import { Notice } from "@/components/notice";
import { iconGradient } from "@/lib/apps";
import { requireProfile } from "@/lib/auth";
import Link from "next/link";
import { loadCustomApis } from "@/lib/custom-apis";
import { INTEGRATIONS } from "@/lib/integrations";
import { loadMcpServers } from "@/lib/mcp";
import { SECRETS_SETUP_MESSAGE, getJsonSecret, secretsAvailable } from "@/lib/secrets";
import {
  addMcpServer,
  disconnectIntegration,
  saveIntegration,
  testIntegration,
  testMcpServer,
  updateMcpServer,
} from "../platform-actions";
import { can } from "@/lib/policy";

export default async function IntegrationsPage({ searchParams }: PageProps<"/integrations">) {
  const { supabase, profile } = await requireProfile();
  const { ok, error } = await searchParams;
  const isAdmin = can(profile, "integrations.manage");

  // Admins can read saved settings; advisors only learn which apps are connected.
  const { data: rows } = isAdmin
    ? await supabase.from("integration_connections").select("id, config")
    : { data: null };
  const saved = new Map<string, Record<string, string>>((rows ?? []).map((r) => [r.id, r.config]));
  const { data: connectedIds } = await supabase.rpc("connected_integrations");
  const connected = new Set<string>((connectedIds as string[] | null) ?? []);

  // Only which secret fields are filled in is used below; the values never leave the server.
  const savedSecrets = new Map<string, Set<string>>();
  if (isAdmin) {
    for (const integration of INTEGRATIONS) {
      const secrets = await getJsonSecret(`integration:${integration.id}`);
      savedSecrets.set(integration.id, new Set(Object.keys(secrets)));
    }
  }
  const [apis, mcpServers] = await Promise.all([loadCustomApis(supabase), loadMcpServers(supabase)]);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-brand">Integrations</h1>
        <p className="mt-1 max-w-2xl text-sm text-slate-600">
          Connect the apps SAVI already uses. Once connected, an app&apos;s actions become tools you
          can give to agents.
        </p>
      </div>
      <Notice ok={ok} error={error} />
      {isAdmin && !secretsAvailable() && (
        <p className="rounded-md border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          {SECRETS_SETUP_MESSAGE}
        </p>
      )}

      <div className="grid gap-6 lg:grid-cols-2">
        {INTEGRATIONS.map((integration) => {
          const config = saved.get(integration.id) ?? {};
          const isConnected = connected.has(integration.id);
          return (
            <section key={integration.id} className="card space-y-4">
              <div className="flex items-start gap-3">
                <span
                  className="flex size-11 shrink-0 items-center justify-center rounded-xl text-lg font-semibold text-white"
                  style={{ background: iconGradient(integration.colors) }}
                  aria-hidden
                >
                  {integration.name[0]}
                </span>
                <div className="min-w-0 flex-1">
                  <h2 className="font-semibold text-brand">{integration.name}</h2>
                  <p className="text-sm text-slate-600">{integration.description}</p>
                </div>
                <span
                  className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-medium ${
                    isConnected ? "bg-emerald-100 text-emerald-800" : "bg-slate-100 text-slate-600"
                  }`}
                >
                  {isConnected ? "Connected" : "Not connected"}
                </span>
              </div>

              <div>
                <p className="text-xs font-medium uppercase tracking-wide text-slate-500">
                  Tools for agents
                </p>
                <ul className="mt-1 flex flex-wrap gap-1.5">
                  {integration.tools.map((tool) => (
                    <li key={tool.name} className="rounded-full bg-slate-100 px-2 py-0.5 text-xs text-slate-700">
                      {tool.label}
                    </li>
                  ))}
                </ul>
              </div>

              {isAdmin ? (
                <form className="space-y-3 border-t border-slate-200 pt-4">
                  <input type="hidden" name="id" value={integration.id} />
                  {integration.fields.map((field) => {
                    const hasValue = field.secret
                      ? Boolean(savedSecrets.get(integration.id)?.has(field.key))
                      : Boolean(config[field.key]);
                    const inputId = `${integration.id}-${field.key}`;
                    return (
                      <div key={field.key}>
                        <label className="label" htmlFor={inputId}>
                          {field.label}
                          {field.optional && <span className="font-normal text-slate-400"> (optional)</span>}
                        </label>
                        <input
                          id={inputId}
                          name={field.key}
                          className="input"
                          type={field.secret ? "password" : "text"}
                          autoComplete="off"
                          defaultValue={field.secret ? "" : (config[field.key] ?? "")}
                          placeholder={
                            field.secret && hasValue ? "Saved. Leave blank to keep it." : field.placeholder
                          }
                        />
                        {field.help && <p className="hint">{field.help}</p>}
                      </div>
                    );
                  })}
                  <div className="flex flex-wrap gap-2 pt-1">
                    <button className="btn" formAction={saveIntegration}>
                      {isConnected ? "Save changes" : "Connect"}
                    </button>
                    {integration.test && (
                      <button className="btn-secondary" formAction={testIntegration}>
                        Test connection
                      </button>
                    )}
                    {isConnected && (
                      <button className="btn-danger ml-auto" formAction={disconnectIntegration}>
                        Disconnect
                      </button>
                    )}
                  </div>
                </form>
              ) : (
                <p className="border-t border-slate-200 pt-3 text-sm text-slate-500">
                  An admin manages this connection.
                </p>
              )}
            </section>
          );
        })}
      </div>

      <section className="space-y-4">
        <div>
          <h2 className="text-lg font-semibold text-brand">Apps for the assistant (MCP)</h2>
          <p className="mt-1 max-w-2xl text-sm text-slate-600">
            Connect other apps that offer an MCP server, such as Zapier, Make or Canva. Their tools
            become available in Chat and to agents. Anything that changes something in those apps
            waits for the advisor&apos;s approval first.
          </p>
        </div>
        {mcpServers.length > 0 && (
          <ul className="grid gap-4 lg:grid-cols-2">
            {mcpServers.map((server) => (
              <li key={server.id} className="card space-y-3">
                <div>
                  <span className="flex items-center gap-2">
                    <span className="font-semibold text-brand">{server.name}</span>
                    <span
                      className={`rounded-full px-2 py-0.5 text-xs font-medium ${
                        server.enabled ? "bg-emerald-100 text-emerald-800" : "bg-slate-100 text-slate-600"
                      }`}
                    >
                      {server.enabled ? "On" : "Off"}
                    </span>
                  </span>
                  {server.description && <p className="mt-1 text-sm text-slate-600">{server.description}</p>}
                  {isAdmin && <p className="mt-1 truncate font-mono text-xs text-slate-500">{server.url}</p>}
                </div>
                {isAdmin && (
                  <>
                    <form className="flex flex-wrap gap-2">
                      <input type="hidden" name="id" value={server.id} />
                      <button className="btn-secondary" formAction={testMcpServer}>
                        Test
                      </button>
                      <button
                        className="btn-secondary"
                        formAction={updateMcpServer}
                        name="intent"
                        value={server.enabled ? "off" : "on"}
                      >
                        {server.enabled ? "Switch off" : "Switch on"}
                      </button>
                      <button className="btn-danger ml-auto" formAction={updateMcpServer} name="intent" value="delete">
                        Remove
                      </button>
                    </form>
                    <form action={updateMcpServer} className="flex gap-2">
                      <input type="hidden" name="id" value={server.id} />
                      <input
                        name="key"
                        type="password"
                        autoComplete="off"
                        aria-label={`New key for ${server.name}`}
                        placeholder="Paste a new key to replace it"
                        className="input flex-1 font-mono"
                      />
                      <button className="btn-secondary" name="intent" value="key">
                        Save key
                      </button>
                    </form>
                  </>
                )}
              </li>
            ))}
          </ul>
        )}
        {isAdmin ? (
          <form action={addMcpServer} className="card grid gap-3 sm:grid-cols-2">
            <h3 className="font-semibold text-brand sm:col-span-2">Connect an app</h3>
            <div>
              <label className="label" htmlFor="mcp-name">
                Name
              </label>
              <input id="mcp-name" name="name" className="input" placeholder="e.g. Zapier" required />
            </div>
            <div>
              <label className="label" htmlFor="mcp-url">
                MCP server address
              </label>
              <input id="mcp-url" name="url" type="url" className="input font-mono" placeholder="https://…" required />
            </div>
            <div>
              <label className="label" htmlFor="mcp-key">
                Key or token <span className="font-normal text-slate-400">(if the app gives you one)</span>
              </label>
              <input id="mcp-key" name="key" type="password" autoComplete="off" className="input font-mono" />
            </div>
            <div>
              <label className="label" htmlFor="mcp-description">
                What it is for <span className="font-normal text-slate-400">(optional)</span>
              </label>
              <input id="mcp-description" name="description" className="input" placeholder="e.g. Posts to Facebook and Instagram" />
            </div>
            <div className="sm:col-span-2">
              <button className="btn">Connect</button>
            </div>
          </form>
        ) : (
          mcpServers.length === 0 && (
            <div className="card py-8 text-center text-sm text-slate-500">No apps connected yet.</div>
          )
        )}
      </section>

      <section className="space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold text-brand">Your own API connections</h2>
            <p className="mt-1 max-w-2xl text-sm text-slate-600">
              Connect any other app that has an API: give its web address and key, then describe
              what it can do. Each action becomes a tool for agents. No code needed.
            </p>
          </div>
          {isAdmin && (
            <Link className="btn" href="/integrations/apis/new">
              Add an API
            </Link>
          )}
        </div>
        {apis.length === 0 ? (
          <div className="card py-8 text-center text-sm text-slate-500">
            No API connections yet.
          </div>
        ) : (
          <ul className="grid gap-4 lg:grid-cols-2">
            {apis.map((api) => {
              const body = (
                <>
                  <span className="flex items-center gap-2">
                    <span className="font-semibold text-brand">{api.name}</span>
                    <span
                      className={`rounded-full px-2 py-0.5 text-xs font-medium ${
                        api.enabled ? "bg-emerald-100 text-emerald-800" : "bg-slate-100 text-slate-600"
                      }`}
                    >
                      {api.enabled ? "On" : "Off"}
                    </span>
                  </span>
                  {api.description && <span className="mt-1 block text-sm text-slate-600">{api.description}</span>}
                  <span className="mt-2 flex flex-wrap gap-1.5">
                    {api.custom_api_actions.map((action) => (
                      <span key={action.id} className="rounded-full bg-slate-100 px-2 py-0.5 text-xs text-slate-700">
                        {action.name}
                      </span>
                    ))}
                    {api.custom_api_actions.length === 0 && (
                      <span className="text-xs text-slate-500">No actions yet</span>
                    )}
                  </span>
                </>
              );
              return (
                <li key={api.id}>
                  {isAdmin ? (
                    <Link href={`/integrations/apis/${api.id}`} className="card block transition-shadow hover:shadow-md">
                      {body}
                    </Link>
                  ) : (
                    <div className="card">{body}</div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
