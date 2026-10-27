"use client";

import { useState } from "react";
import { addMcpServer } from "@/app/(app)/platform-actions";
import { MCP_CATALOG, type CatalogApp } from "@/lib/mcp-catalog";

const CATEGORIES = [...new Set(MCP_CATALOG.map((app) => app.category))];

/**
 * Connect (admins) or request (everyone else) an app over MCP. Choosing an app
 * from the directory fills in its address and how it signs in; "Other app"
 * takes any MCP server address.
 */
export function McpConnectForm({ isAdmin, callbackUrl }: { isAdmin: boolean; callbackUrl: string }) {
  const [app, setApp] = useState<CatalogApp | null>(null);
  const [other, setOther] = useState(false);
  const [authType, setAuthType] = useState<"oauth" | "key">("oauth");
  // Remounts the fields so each choice starts from that app's values.
  const [version, setVersion] = useState(0);

  function choose(id: string) {
    const next = MCP_CATALOG.find((a) => a.id === id) ?? null;
    setApp(next);
    setOther(id === "other");
    setAuthType(next?.authType ?? "oauth");
    setVersion((v) => v + 1);
  }

  const chosen = Boolean(app) || other;
  const showClient = authType === "oauth" && (other || Boolean(app?.ownClient));

  return (
    <form action={addMcpServer} className="card grid gap-3 sm:grid-cols-2">
      <div className="sm:col-span-2">
        <h3 className="font-semibold text-brand">{isAdmin ? "Connect an app" : "Request an app"}</h3>
        <p className="mt-1 text-sm text-slate-600">
          No code needed: choose the app and follow the steps.
          {!isAdmin && " Your request goes to the approvers, and the app works once one of them approves it."}
        </p>
      </div>

      <div className="sm:col-span-2">
        <label className="label" htmlFor="mcp-app">
          App
        </label>
        <select id="mcp-app" className="input" defaultValue="" onChange={(e) => choose(e.target.value)}>
          <option value="" disabled>
            Choose an app…
          </option>
          {CATEGORIES.map((category) => (
            <optgroup key={category} label={category}>
              {MCP_CATALOG.filter((a) => a.category === category).map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}: {a.description}
                </option>
              ))}
            </optgroup>
          ))}
          <option value="other">Other app (I have its MCP address)</option>
        </select>
      </div>

      {chosen && (
        <div key={version} className="contents">
          {app && (
            <div className="space-y-2 text-sm sm:col-span-2">
              <p className="rounded-md bg-slate-50 px-3 py-2 text-slate-700">{app.help}</p>
              {app.sensitive && (
                <p className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-amber-900">
                  This reaches systems where a change could break something or spend money. The assistant can
                  read freely, and every change waits for approval each time it is used.
                </p>
              )}
            </div>
          )}
          <div>
            <label className="label" htmlFor="mcp-name">
              Name
            </label>
            <input id="mcp-name" name="name" className="input" defaultValue={app?.name ?? ""} required />
          </div>
          <div>
            <label className="label" htmlFor="mcp-url">
              MCP server address
            </label>
            <input
              id="mcp-url"
              name="url"
              type="url"
              className="input font-mono"
              defaultValue={app?.url ?? ""}
              placeholder="https://…"
              required
            />
          </div>
          <div>
            <label className="label" htmlFor="mcp-auth">
              How it signs in
            </label>
            <select
              id="mcp-auth"
              name="auth_type"
              className="input"
              value={authType}
              onChange={(e) => setAuthType(e.target.value === "key" ? "key" : "oauth")}
            >
              <option value="oauth">Sign in on the app&apos;s own page</option>
              <option value="key">With a key or token</option>
            </select>
          </div>
          <div>
            <label className="label" htmlFor="mcp-description">
              What it is for <span className="font-normal text-slate-400">(optional)</span>
            </label>
            <input id="mcp-description" name="description" className="input" defaultValue={app?.description ?? ""} />
          </div>
          {authType === "key" && (
            <div className="sm:col-span-2">
              <label className="label" htmlFor="mcp-key">
                Key or token
              </label>
              <input id="mcp-key" name="key" type="password" autoComplete="off" className="input font-mono" />
              <p className="hint">Stored encrypted. Nobody can see it again, and it is never sent to the AI model.</p>
            </div>
          )}
          {showClient && (
            <details className="sm:col-span-2" open={Boolean(app?.ownClient)}>
              <summary className="cursor-pointer text-sm font-medium text-slate-700">
                Your own sign-in client{app?.ownClient ? " (needed for this app)" : " (only if the app asks for one)"}
              </summary>
              <p className="mt-2 text-sm text-slate-600">
                Register a client with the app using this return address, then enter its details:{" "}
                <code className="break-all rounded bg-slate-100 px-1">{callbackUrl}</code>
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
                  <input
                    id="mcp-client-secret"
                    name="client_secret"
                    type="password"
                    autoComplete="off"
                    className="input font-mono"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="label" htmlFor="mcp-scope">
                    Scopes <span className="font-normal text-slate-400">(space-separated, if the app asks for them)</span>
                  </label>
                  <input
                    id="mcp-scope"
                    name="scope"
                    autoComplete="off"
                    className="input font-mono"
                    defaultValue={app?.ownClient?.scope ?? ""}
                  />
                </div>
              </div>
            </details>
          )}
          <div className="sm:col-span-2">
            <button className="btn">{isAdmin ? "Connect" : "Send for approval"}</button>
          </div>
        </div>
      )}
    </form>
  );
}
