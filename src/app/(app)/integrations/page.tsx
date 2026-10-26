import { Notice } from "@/components/notice";
import { iconGradient } from "@/lib/apps";
import { requireProfile } from "@/lib/auth";
import Link from "next/link";
import { loadCustomApis } from "@/lib/custom-apis";
import { INTEGRATIONS } from "@/lib/integrations";
import { hubOrigin, loadMcpServers, oauthProviderFor } from "@/lib/mcp";
import { OAUTH_CALLBACK_PATH } from "@/lib/mcp-oauth";
import { SECRETS_SETUP_MESSAGE, getJsonSecret, secretsAvailable } from "@/lib/secrets";
import {
  addMcpServer,
  disconnectIntegration,
  saveIntegration,
  startMcpSignIn,
  testIntegration,
  testMcpServer,
  updateMcpServer,
} from "../platform-actions";
import { can } from "@/lib/policy";

export default async function IntegrationsPage({ searchParams }: PageProps<"/integrations">) {
  const { supabase, profile } = await requireProfile();
  const { ok, error } = await searchParams;
  const isAdmin = can(profile, "integrations.manage");
  const canApprove = can(profile, "integrations.approve");
  const canRequest = can(profile, "integrations.request");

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
  // Everyone sees what is connected; requests only their own, and approvers all of them.
  const visible = <T extends { status: string; requested_by: string | null }>(rows: T[]) =>
    rows.filter((r) => r.status === "approved" || canApprove || r.requested_by === profile.id);
  const [allApis, allServers] = await Promise.all([loadCustomApis(supabase), loadMcpServers(supabase)]);
  const apis = visible(allApis);
  const mcpServers = visible(allServers);
  const mine = (row: { requested_by: string | null; status: string }) => row.requested_by === profile.id && row.status !== "approved";
  // Only whether each app is signed in is used; the sign-in itself never leaves the server.
  const signedIn = new Set<string>();
  if (canApprove || mcpServers.some((m) => m.requested_by === profile.id)) {
    for (const server of mcpServers.filter((m) => m.auth_type === "oauth" && m.status === "approved")) {
      if (await (await oauthProviderFor(server)).signedIn()) signedIn.add(server.id);
    }
  }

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
            Connect other apps that offer an MCP server, such as Zapier, Make, Canva or Google Drive. Their
            tools become available in Chat and to agents once approved. Anything that changes something in
            those apps waits for the advisor&apos;s approval first.
          </p>
        </div>
        {mcpServers.length > 0 && (
          <ul className="grid gap-4 lg:grid-cols-2">
            {mcpServers.map((server) => {
              const approved = server.status === "approved";
              const canSignIn = approved && server.auth_type === "oauth" && (canApprove || server.requested_by === profile.id);
              const canTest = canApprove || server.requested_by === profile.id;
              const ownRequest = mine(server);
              return (
                <li key={server.id} className="card space-y-3">
                  <div>
                    <span className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-brand">{server.name}</span>
                      <ConnectionStatus status={server.status} enabled={server.enabled} />
                    </span>
                    {server.description && <p className="mt-1 text-sm text-slate-600">{server.description}</p>}
                    {(canApprove || ownRequest) && (
                      <p className="mt-1 truncate font-mono text-xs text-slate-500">{server.url}</p>
                    )}
                    {server.status === "declined" && server.review_note && (
                      <p className="mt-1 text-sm text-slate-700">Approver&apos;s note: {server.review_note}</p>
                    )}
                    {canSignIn && (
                      <p className={`mt-1 text-xs font-medium ${signedIn.has(server.id) ? "text-emerald-700" : "text-amber-800"}`}>
                        {signedIn.has(server.id) ? "Signed in" : "Not signed in yet"}
                      </p>
                    )}
                  </div>
                  {(isAdmin || canSignIn || canTest || ownRequest) && (
                    <form className="flex flex-wrap gap-2">
                      <input type="hidden" name="id" value={server.id} />
                      {canSignIn && (
                        <button className={signedIn.has(server.id) ? "btn-secondary" : "btn"} formAction={startMcpSignIn}>
                          {signedIn.has(server.id) ? "Sign in again" : "Sign in"}
                        </button>
                      )}
                      {canTest && (server.auth_type === "key" || signedIn.has(server.id)) && (
                        <button className="btn-secondary" formAction={testMcpServer}>
                          Test
                        </button>
                      )}
                      {isAdmin && approved && (
                        <button
                          className="btn-secondary"
                          formAction={updateMcpServer}
                          name="intent"
                          value={server.enabled ? "off" : "on"}
                        >
                          {server.enabled ? "Switch off" : "Switch on"}
                        </button>
                      )}
                      {(isAdmin || ownRequest) && (
                        <button className="btn-danger ml-auto" formAction={updateMcpServer} name="intent" value="delete">
                          {isAdmin ? "Remove" : "Withdraw"}
                        </button>
                      )}
                    </form>
                  )}
                  {(isAdmin || ownRequest) && server.auth_type === "key" && (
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
                  )}
                </li>
              );
            })}
          </ul>
        )}
        {canRequest ? (
          <form action={addMcpServer} className="card grid gap-3 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <h3 className="font-semibold text-brand">{isAdmin ? "Connect an app" : "Request an app"}</h3>
              {!isAdmin && (
                <p className="mt-1 text-sm text-slate-600">
                  No code needed. Your request goes to the approvers, and the app works once one of them approves it.
                </p>
              )}
            </div>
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
              <label className="label" htmlFor="mcp-auth">
                How it signs in
              </label>
              <select id="mcp-auth" name="auth_type" className="input" defaultValue="oauth">
                <option value="oauth">Sign in on the app&apos;s page (Canva, Google Drive)</option>
                <option value="key">With a key or token (Zapier, Make)</option>
              </select>
            </div>
            <div>
              <label className="label" htmlFor="mcp-key">
                Key or token <span className="font-normal text-slate-400">(only for key sign-in)</span>
              </label>
              <input id="mcp-key" name="key" type="password" autoComplete="off" className="input font-mono" />
            </div>
            <div>
              <label className="label" htmlFor="mcp-description">
                What it is for <span className="font-normal text-slate-400">(optional)</span>
              </label>
              <input id="mcp-description" name="description" className="input" placeholder="e.g. Posts to Facebook and Instagram" />
            </div>
            <details className="sm:col-span-2">
              <summary className="cursor-pointer text-sm font-medium text-slate-700">
                Your own sign-in client (needed for Google)
              </summary>
              <p className="mt-2 text-sm text-slate-600">
                Some apps, such as Google, only accept a client you register with them. Create one there
                with this return address, then enter its details:{" "}
                <code className="break-all rounded bg-slate-100 px-1">{`${hubOrigin()}${OAUTH_CALLBACK_PATH}`}</code>
              </p>
              <div className="mt-3 grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="label" htmlFor="mcp-client-id">
                    Client ID
                  </label>
                  <input id="mcp-client-id" name="client_id" autoComplete="off" className="input font-mono" />
                </div>
                <div>
                  <label className="label" htmlFor="mcp-client-secret">
                    Client secret
                  </label>
                  <input id="mcp-client-secret" name="client_secret" type="password" autoComplete="off" className="input font-mono" />
                </div>
                <div className="sm:col-span-2">
                  <label className="label" htmlFor="mcp-scope">
                    Scopes <span className="font-normal text-slate-400">(space-separated, if the app asks for them)</span>
                  </label>
                  <input id="mcp-scope" name="scope" autoComplete="off" className="input font-mono" />
                </div>
              </div>
            </details>
            <div className="sm:col-span-2">
              <button className="btn">{isAdmin ? "Connect" : "Send for approval"}</button>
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
          {canRequest && (
            <Link className="btn" href="/integrations/apis/new">
              {isAdmin ? "Add an API" : "Request an API"}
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
                    <ConnectionStatus status={api.status} enabled={api.enabled} />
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
                  {isAdmin || mine(api) ? (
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

/** On or off once approved; otherwise where the request stands. */
function ConnectionStatus({ status, enabled }: { status: string; enabled: boolean }) {
  const [label, style] =
    status === "pending"
      ? ["Waiting for approval", "bg-amber-100 text-amber-900"]
      : status === "declined"
        ? ["Declined", "bg-red-100 text-red-800"]
        : enabled
          ? ["On", "bg-emerald-100 text-emerald-800"]
          : ["Off", "bg-slate-100 text-slate-600"];
  return <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${style}`}>{label}</span>;
}
