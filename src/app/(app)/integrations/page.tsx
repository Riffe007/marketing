import { McpConnectForm } from "@/components/mcp-connect-form";
import { LetterTile } from "@/components/agent-icon";
import { SecretInput } from "@/components/secret-input";
import { Notice } from "@/components/notice";
import { requireProfile } from "@/lib/auth";
import Link from "next/link";
import { loadCustomApis } from "@/lib/custom-apis";
import { INTEGRATIONS } from "@/lib/integrations";
import { hubOrigin, loadMcpServers, oauthProviderFor } from "@/lib/mcp";
import { OAUTH_CALLBACK_PATH } from "@/lib/mcp-oauth";
import { SECRETS_SETUP_MESSAGE, getJsonSecret, secretsAvailable } from "@/lib/secrets";
import {
  disconnectIntegration,
  saveIntegration,
  startMcpSignIn,
  startSocialSignIn,
  testIntegration,
  testIntegrationRequest,
  testMcpServer,
  updateMcpServer,
} from "../platform-actions";
import { can } from "@/lib/policy";
import { setupGuides } from "@/lib/setup-guide";
import { expired, isSocial, socialAccount, socialCallbackUrl } from "@/lib/social";

const SETUP_IDS = new Set(setupGuides("").map((guide) => guide.id));
const day = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "America/New_York" });

export default async function IntegrationsPage({ searchParams }: PageProps<"/integrations">) {
  const { supabase, profile } = await requireProfile();
  const { ok, error, open } = await searchParams;
  const isAdmin = can(profile, "integrations.manage");
  const canApprove = can(profile, "integrations.approve");
  const canRequest = can(profile, "integrations.request");

  // Admins read every saved setting; approvers and requesters only what the database lets them see.
  // Credentials are not in these rows.
  const { data: rows } = await supabase
    .from("integration_connections")
    .select("id, config, status, requested_by, review_note");
  const saved = new Map((rows ?? []).map((r) => [r.id as string, r]));
  const { data: connectedIds } = await supabase.rpc("connected_integrations");
  const connected = new Set<string>((connectedIds as string[] | null) ?? []);

  /** Who may fill in the form: admins always; anyone else for a requestable integration, until it is approved. */
  const mayFill = (integration: (typeof INTEGRATIONS)[number]) => {
    if (isAdmin) return true;
    const row = saved.get(integration.id);
    return Boolean(integration.requestable && canRequest && (!row || (row.requested_by === profile.id && row.status !== "approved")));
  };

  // Only which secret fields are filled in is used below; the values never leave the server.
  const savedSecrets = new Map<string, Set<string>>();
  for (const integration of INTEGRATIONS) {
    if (!saved.has(integration.id) || !mayFill(integration)) continue;
    const secrets = await getJsonSecret(`integration:${integration.id}`);
    savedSecrets.set(integration.id, new Set(Object.keys(secrets)));
  }
  // Only the account's name and expiry are shown; the sign-in itself stays on the server.
  const social = new Map<string, { name: string; expired: boolean; until: string | null }>();
  for (const id of isAdmin ? [...connected].filter(isSocial) : []) {
    const account = await socialAccount(id);
    if (account) {
      social.set(id, {
        name: account.accountName + (account.instagramName ? ` and @${account.instagramName}` : ""),
        expired: expired(account),
        until: account.expiresAt ? day.format(new Date(account.expiresAt)) : null,
      });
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
          Connect the apps SAVI already uses. You only do this once for each app, and the guide walks you
          through it.
        </p>
        {isAdmin && (
          <p className="mt-1 text-sm">
            <Link className="underline" href="/setup">
              Open the setup guide
            </Link>
          </p>
        )}
      </div>
      <Notice ok={ok} error={error} />
      {isAdmin && !secretsAvailable() && (
        <p className="rounded-md border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          {SECRETS_SETUP_MESSAGE}
        </p>
      )}

      <div className="grid items-start gap-6 lg:grid-cols-2">
        {INTEGRATIONS.map((integration) => {
          const row = saved.get(integration.id);
          const config = (row?.config as Record<string, string> | undefined) ?? {};
          const isConnected = connected.has(integration.id);
          const request = row && row.status !== "approved" ? row : null;
          const ownRequest = request?.requested_by === profile.id;
          return (
            <section key={integration.id} id={integration.id} className="card scroll-mt-24 space-y-4">
              <div className="flex items-center gap-3">
                <LetterTile letter={integration.name[0]} color={integration.colors[0]} />
                <div className="min-w-0 flex-1">
                  <h2 className="font-semibold text-brand">{integration.name}</h2>
                </div>
                {request ? (
                  <ConnectionStatus status={request.status} enabled={false} />
                ) : (
                  <span
                    className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-medium ${
                      isConnected ? "bg-emerald-100 text-emerald-800" : "bg-slate-100 text-slate-600"
                    }`}
                  >
                    {isConnected ? "Connected" : "Not connected"}
                  </span>
                )}
              </div>
              <p className="text-sm text-slate-600">{integration.description}</p>
              {request?.status === "declined" && request.review_note && (canApprove || ownRequest) && (
                <p className="text-sm text-slate-700">Approver&apos;s note: {request.review_note}</p>
              )}

              {isAdmin && !isConnected && SETUP_IDS.has(integration.id) && (
                <Link className="btn" href={`/setup?open=${integration.id}#${integration.id}`}>
                  Show me how to connect it
                </Link>
              )}
                  {integration.signIn && isAdmin && isConnected && (
                    <form action={startSocialSignIn} className="flex flex-wrap items-center gap-2 text-sm text-slate-700">
                      <input type="hidden" name="id" value={integration.id} />
                      <button className={social.has(integration.id) ? "btn-secondary" : "btn"}>
                        {social.has(integration.id) ? "Sign in again" : "Sign in"}
                      </button>
                      <span>
                        {!social.has(integration.id)
                          ? "Not signed in yet."
                          : social.get(integration.id)!.expired
                            ? "The sign-in has expired. Sign in again."
                            : `Signed in to ${social.get(integration.id)!.name}${social.get(integration.id)!.until ? ` until ${social.get(integration.id)!.until}` : ""}.`}
                      </span>
                    </form>
                  )}
              <details open={open === integration.id} className="group border-t border-slate-200 pt-3">
                <summary className="cursor-pointer text-sm font-medium text-slate-700">
                  {isConnected ? "Settings" : isAdmin ? "I have the details to paste" : "Details"}
                </summary>
                <div className="mt-3 space-y-4">
              {integration.signIn && isAdmin && (
                <div className="space-y-2 text-sm text-slate-700">
                  <ol className="list-decimal space-y-1 pl-5">
                    {integration.signIn.steps.map((step) => (
                      <li key={step}>{step}</li>
                    ))}
                  </ol>
                  <p>
                    <a className="underline" href={integration.signIn.setupUrl} target="_blank" rel="noreferrer">
                      Open the developer page
                    </a>
                  </p>
                  <p>
                    Return address: <code className="select-all break-all rounded bg-slate-100 px-1">{socialCallbackUrl()}</code>
                  </p>
                </div>
              )}

              {integration.tools.length > 0 && <div>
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
              </div>}

              {mayFill(integration) ? (
                <form className="space-y-3">
                  {!isAdmin && (
                    <p className="text-sm text-slate-600">
                      No code needed. Your request goes to the approvers, and {integration.name} works once one of
                      them approves it.
                    </p>
                  )}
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
                        <FieldInput
                          id={inputId}
                          name={field.key}
                          secret={Boolean(field.secret)}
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
                      {isAdmin
                        ? request
                          ? "Connect and approve"
                          : isConnected
                            ? "Save changes"
                            : "Connect"
                        : request
                          ? "Send again for approval"
                          : "Send for approval"}
                    </button>
                    {integration.test && (
                      <button className="btn-secondary" formAction={testIntegration}>
                        Test connection
                      </button>
                    )}
                    {row && (
                      <button className="btn-danger ml-auto" formAction={disconnectIntegration}>
                        {isAdmin ? (request ? "Remove request" : "Disconnect") : "Withdraw"}
                      </button>
                    )}
                  </div>
                </form>
              ) : request?.status === "pending" && canApprove ? (
                <form className="flex flex-wrap items-center gap-2 border-t border-slate-200 pt-3">
                  <input type="hidden" name="id" value={integration.id} />
                  {config.instance_url && (
                    <p className="w-full break-all font-mono text-xs text-slate-500">{config.instance_url}</p>
                  )}
                  {integration.test && (
                    <button className="btn-secondary" formAction={testIntegrationRequest}>
                      Test
                    </button>
                  )}
                  <Link className="btn" href="/approvals">
                    Decide on Approvals
                  </Link>
                </form>
              ) : (
                <p className="border-t border-slate-200 pt-3 text-sm text-slate-500">
                  {request ? "Waiting for an approver." : "An admin manages this connection."}
                </p>
              )}
                </div>
              </details>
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
                  {isAdmin && approved && (
                    <form action={updateMcpServer} className="flex flex-wrap items-start gap-2">
                      <input type="hidden" name="id" value={server.id} />
                      <label className="flex flex-1 items-start gap-2 text-sm text-slate-700">
                        <input
                          type="checkbox"
                          name="trust_read_only_hints"
                          defaultChecked={server.trust_read_only_hints}
                          className="mt-1"
                        />
                        <span>
                          Run tools this app marks as read-only without asking
                          <span className="block text-xs text-slate-500">
                            This trusts the app&apos;s own labels. Only tick it for an app you trust; otherwise every
                            tool waits for the person&apos;s approval.
                          </span>
                        </span>
                      </label>
                      <button className="btn-secondary" name="intent" value="trust">
                        Save
                      </button>
                    </form>
                  )}
                  {(isAdmin || ownRequest) && server.auth_type === "key" && (
                    <form action={updateMcpServer} className="flex gap-2">
                      <input type="hidden" name="id" value={server.id} />
                      <SecretInput
                        name="key"
                        aria-label={`New key for ${server.name}`}
                        placeholder="Paste a new key to replace it"
                        className="flex-1 font-mono"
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
          <McpConnectForm isAdmin={isAdmin} callbackUrl={`${hubOrigin()}${OAUTH_CALLBACK_PATH}`} />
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

function FieldInput({ secret, ...props }: { secret: boolean; id: string; name: string; defaultValue: string; placeholder?: string }) {
  return secret ? <SecretInput {...props} /> : <input {...props} className="input" autoComplete="off" data-1p-ignore data-lpignore="true" />;
}
