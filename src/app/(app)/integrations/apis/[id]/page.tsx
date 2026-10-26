import Link from "next/link";
import { notFound } from "next/navigation";
import { addApiAction, deleteApiAction, deleteCustomApi } from "@/app/(app)/platform-actions";
import { ApiConnectionForm } from "@/components/api-connection-form";
import { Notice } from "@/components/notice";
import { requireProfile } from "@/lib/auth";
import { METHODS, PARAM_ROWS, apiKeyFor, loadCustomApis } from "@/lib/custom-apis";
import { can } from "@/lib/policy";
import { savedSecretNames } from "@/lib/secrets";

export default async function ApiPage({ params, searchParams }: PageProps<"/integrations/apis/[id]">) {
  const { id } = await params;
  const { ok, error } = await searchParams;
  const { supabase, profile } = await requireProfile();
  const isAdmin = can(profile, "integrations.manage");

  const api = (await loadCustomApis(supabase)).find((a) => a.id === id);
  // Admins manage every connection; others only their own request until it is approved.
  if (!api || !(isAdmin || (api.requested_by === profile.id && api.status !== "approved"))) notFound();
  const hasSecret = (await savedSecretNames(apiKeyFor(id))).has(apiKeyFor(id));

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <Link href="/integrations" className="text-sm text-slate-600 hover:text-brand">
        ← Back to integrations
      </Link>
      <h1 className="text-2xl font-semibold text-brand">{api.name}</h1>
      {api.status !== "approved" && (
        <p className="rounded-md border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          {api.status === "pending"
            ? "Waiting for approval. Approvers see this request on the Approvals screen, and it works once one of them approves it."
            : `Declined${api.review_note ? `: ${api.review_note}` : "."} Change it and save to send it for approval again.`}
        </p>
      )}
      <Notice ok={ok} error={error} />

      <ApiConnectionForm api={api} hasSecret={hasSecret} isAdmin={isAdmin} />

      <section className="card space-y-4">
        <div>
          <h2 className="font-semibold text-brand">What it can do</h2>
          <p className="mt-1 text-sm text-slate-600">
            Each action is one thing an agent can ask this app to do.
          </p>
        </div>
        {api.custom_api_actions.length === 0 ? (
          <p className="text-sm text-slate-500">No actions yet. Add the first one below.</p>
        ) : (
          <ul className="divide-y divide-slate-200">
            {api.custom_api_actions.map((action) => (
              <li key={action.id} className="flex items-start gap-3 py-3">
                <div className="min-w-0 flex-1">
                  <p className="font-medium text-slate-900">
                    {action.name}
                    {action.side_effect && (
                      <span className="ml-2 rounded bg-amber-100 px-1.5 py-0.5 text-xs font-medium text-amber-900">
                        needs approval
                      </span>
                    )}
                  </p>
                  <p className="text-sm text-slate-600">{action.description}</p>
                  <p className="mt-1 truncate font-mono text-xs text-slate-500">
                    {action.method} {action.path}
                    {action.params.length > 0 && ` · ${action.params.map((p) => p.name).join(", ")}`}
                  </p>
                </div>
                <form action={deleteApiAction}>
                  <input type="hidden" name="api_id" value={api.id} />
                  <input type="hidden" name="id" value={action.id} />
                  <button className="btn-danger">Remove</button>
                </form>
              </li>
            ))}
          </ul>
        )}
      </section>

      <form action={addApiAction} className="card space-y-4">
        <input type="hidden" name="api_id" value={api.id} />
        <h2 className="font-semibold text-brand">Add an action</h2>
        <div>
          <label className="label" htmlFor="action_name">
            Name
          </label>
          <input
            id="action_name"
            name="name"
            className="input"
            maxLength={60}
            placeholder="e.g. Find upcoming shifts"
            required
          />
        </div>
        <div>
          <label className="label" htmlFor="action_description">
            What it does and when to use it
          </label>
          <textarea
            id="action_description"
            name="description"
            className="input min-h-20"
            placeholder="e.g. Lists volunteer shifts in a date range. Use it when the advisor asks what help is needed."
            required
          />
          <p className="hint">Agents read this to decide when to use the action, so be specific.</p>
        </div>
        <div className="grid gap-4 sm:grid-cols-[140px_1fr]">
          <div>
            <label className="label" htmlFor="method">
              Request type
            </label>
            <select id="method" name="method" className="input" defaultValue="GET">
              {METHODS.map((m) => (
                <option key={m} value={m}>
                  {m === "GET" ? "GET (read)" : m}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="label" htmlFor="path">
              Path
            </label>
            <input id="path" name="path" className="input font-mono" placeholder="/shifts or /contacts/{id}" />
            <p className="hint">Added to the web address above. Put a detail in the path with {"{curly_braces}"}.</p>
          </div>
        </div>

        <fieldset>
          <legend className="label">Details the agent fills in</legend>
          <p className="hint mb-2 mt-0">
            Leave unused rows blank. “Where” is how the API expects the value; its documentation
            will say.
          </p>
          <div className="space-y-2">
            {Array.from({ length: PARAM_ROWS }, (_, i) => (
              <div key={i} className="grid gap-2 sm:grid-cols-[1fr_2fr_130px_auto] sm:items-center">
                <input
                  name={`p_name_${i}`}
                  aria-label={`Detail ${i + 1} name`}
                  className="input font-mono"
                  placeholder={i === 0 ? "name, e.g. start_date" : "name"}
                />
                <input
                  name={`p_desc_${i}`}
                  aria-label={`Detail ${i + 1} description`}
                  className="input"
                  placeholder={i === 0 ? "what it is, e.g. First day, as YYYY-MM-DD" : "what it is"}
                />
                <select name={`p_in_${i}`} aria-label={`Detail ${i + 1} goes where`} className="input" defaultValue="query">
                  <option value="query">In the query</option>
                  <option value="body">In the body</option>
                  <option value="path">In the path</option>
                </select>
                <label className="flex items-center gap-1.5 text-sm text-slate-700">
                  <input type="checkbox" name={`p_req_${i}`} className="accent-brand" />
                  Required
                </label>
              </div>
            ))}
          </div>
        </fieldset>

        <fieldset className="space-y-2 rounded-md border border-slate-200 bg-slate-50 p-3 text-sm text-slate-700">
          <legend className="sr-only">Approval</legend>
          <p>
            Actions that change something (anything other than GET) ask the advisor for approval
            first, showing exactly what will be sent.
          </p>
          <label className="flex items-center gap-2">
            <input type="checkbox" name="side_effect" className="accent-brand" />
            This is a GET, but still ask for approval
          </label>
          {isAdmin && (
            <label className="flex items-center gap-2">
              <input type="checkbox" name="no_approval" className="accent-brand" />
              This is not a GET, but it only reads data, so do not ask
            </label>
          )}
        </fieldset>

        <button className="btn">Add action</button>
      </form>

      <form action={deleteCustomApi} className="border-t border-slate-200 pt-4">
        <input type="hidden" name="id" value={api.id} />
        <button className="btn-danger">{isAdmin ? "Remove this connection" : "Withdraw this request"}</button>
      </form>
    </div>
  );
}
