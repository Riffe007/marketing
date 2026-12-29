import Link from "next/link";
import { PageHeader } from "@/components/charts/figures";
import { Notice } from "@/components/notice";
import { StatusBadge } from "@/components/status-badge";
import { requireProfile } from "@/lib/auth";
import { channelLabel } from "@/lib/channels";
import { getIntegration } from "@/lib/integrations";
import { can } from "@/lib/policy";
import { reviewContent } from "../campaign-actions";
import { reviewConnection } from "../platform-actions";
import { reviewSite } from "../site-actions";

const when = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
  timeZone: "America/New_York",
});

type Person = { full_name: string | null; email: string } | null;
const who = (p: unknown) => (p as Person)?.full_name || (p as Person)?.email || "Someone";

export default async function ApprovalsPage({ searchParams }: PageProps<"/approvals">) {
  const { supabase, profile } = await requireProfile();
  const { ok, error } = await searchParams;
  const approver = can(profile, "content.approve");
  const { data: othersCanApprove } = await supabase.rpc("other_approver_exists");
  /** Your own work needs a different approver, unless you are the only one there is. */
  const mine = (ownerId: string) => ownerId === profile.id && Boolean(othersCanApprove);

  // Approvers see everything waiting; everyone else sees what they have sent.
  let contentQuery = supabase
    .from("content_items")
    .select("id, user_id, channel, title, body, status, scheduled_for, submitted_at, review_note, revision, media_id, list_id, mailing_lists(name), campaigns(name), profiles!content_items_user_id_fkey(full_name, email)")
    .order("submitted_at", { ascending: true });
  contentQuery = approver
    ? contentQuery.eq("status", "in_review")
    : contentQuery.eq("user_id", profile.id).or("status.eq.in_review,and(status.eq.draft,review_note.not.is.null)");
  let siteQuery = supabase
    .from("sites")
    .select("id, owner_id, name, slug, status, review_note, updated_at, revision, profiles!sites_owner_id_fkey(full_name, email)")
    .order("updated_at");
  siteQuery = approver
    ? siteQuery.eq("status", "in_review")
    : siteQuery.eq("owner_id", profile.id).or("status.eq.in_review,and(status.eq.draft,review_note.not.is.null)");

  // Requests to connect an app or API: approvers see all that are waiting, requesters their own.
  let appQuery = supabase
    .from("mcp_servers")
    .select("id, name, description, url, auth_type, status, review_note, requested_by, created_at, profiles!mcp_servers_requested_by_fkey(full_name, email)")
    .order("created_at");
  appQuery = approver
    ? appQuery.eq("status", "pending")
    : appQuery.eq("requested_by", profile.id).in("status", ["pending", "declined"]);
  let apiQuery = supabase
    .from("custom_apis")
    .select("id, name, description, base_url, status, review_note, requested_by, created_at, profiles!custom_apis_requested_by_fkey(full_name, email), custom_api_actions(name, method, path, side_effect)")
    .order("created_at");
  apiQuery = approver
    ? apiQuery.eq("status", "pending")
    : apiQuery.eq("requested_by", profile.id).in("status", ["pending", "declined"]);

  let builtinQuery = supabase
    .from("integration_connections")
    .select("id, config, status, review_note, requested_by, updated_at, profiles!integration_connections_requested_by_fkey(full_name, email)")
    .order("updated_at");
  builtinQuery = approver
    ? builtinQuery.eq("status", "pending")
    : builtinQuery.eq("requested_by", profile.id).in("status", ["pending", "declined"]);

  const [
    { data: items, error: itemsError },
    { data: sites, error: sitesError },
    { data: apps, error: appsError },
    { data: customApis, error: apisError },
    { data: builtins, error: builtinsError },
  ] = await Promise.all([contentQuery, siteQuery, appQuery, apiQuery, builtinQuery]);
  const loadError =
    itemsError?.message ?? sitesError?.message ?? appsError?.message ?? apisError?.message ?? builtinsError?.message;
  const connections = [
    ...(apps ?? []).map((a) => ({ ...a, kind: "mcp" as const, address: a.url, actions: [] as { name: string; method: string; path: string; side_effect: boolean }[] })),
    ...(customApis ?? []).map((a) => ({
      ...a,
      kind: "api" as const,
      auth_type: null,
      address: a.base_url,
      actions: (a.custom_api_actions ?? []) as { name: string; method: string; path: string; side_effect: boolean }[],
    })),
    ...(builtins ?? []).map((b) => {
      const integration = getIntegration(b.id);
      return {
        ...b,
        kind: "integration" as const,
        name: integration?.name ?? b.id,
        description: integration?.description ?? null,
        auth_type: null,
        address: (b.config as Record<string, string> | null)?.instance_url ?? "",
        actions: [] as { name: string; method: string; path: string; side_effect: boolean }[],
      };
    }),
  ];
  const { data: counts } = items?.some((i) => i.list_id) ? await supabase.rpc("mailing_list_counts") : { data: null };
  const people = new Map(((counts ?? []) as { list_id: string; subscribed: number }[]).map((c) => [c.list_id, Number(c.subscribed)]));
  const empty = !items?.length && !sites?.length && !connections.length;

  return (
    <div className="space-y-4">
      <PageHeader
        title="Approvals"
        description={
          approver
            ? "Everything waiting for your sign-off. Nothing is posted, sent or published until it is approved here."
            : "What you have sent for approval, and anything sent back to you with a note."
        }
        actions={
          !empty && (
            <dl className="flex gap-2 text-xs">
              {(
                [
                  ["Content", items?.length ?? 0],
                  ["Websites", sites?.length ?? 0],
                  ["Connections", connections.length],
                ] as const
              ).map(([label, count]) => (
                <div key={label} className="rounded-md border border-slate-200 bg-slate-50 px-3 py-1.5">
                  <dt className="eyebrow">{label}</dt>
                  <dd className="font-display text-base font-semibold tabular-nums text-white">{count}</dd>
                </div>
              ))}
            </dl>
          )
        }
      />
      <Notice ok={ok} error={loadError ?? error} />

      {empty && !loadError && (
        <div className="panel py-12 text-center text-sm text-slate-500">
          {approver ? "Nothing is waiting for approval." : "You have nothing waiting for approval."}
        </div>
      )}

      <ul className="grid gap-4 xl:grid-cols-2">
        {connections.map((c) => (
          <li key={`${c.kind}-${c.id}`} className="panel flex min-w-0 flex-col">
            <div className="panel-head flex-wrap justify-start gap-2 text-xs text-slate-500">
              <span className="eyebrow text-slate-700">
                {c.kind === "mcp" ? "App connection" : c.kind === "api" ? "API connection" : "Integration"}
              </span>
              <span
                className={`rounded-full px-2 py-0.5 font-medium ring-1 ring-inset ${
                  c.status === "declined" ? "bg-red-50 text-red-700 ring-red-200" : "bg-amber-50 text-amber-900 ring-amber-200"
                }`}
              >
                {c.status === "declined" ? "Declined" : "Waiting for approval"}
              </span>
              <span className="ml-auto text-slate-600">{who(c.profiles)}</span>
            </div>
            <div className="panel-body flex-1 space-y-3">
              <h2 className="font-display font-semibold text-white">{c.name}</h2>
              {c.description && <p className="text-sm text-slate-600">{c.description}</p>}
              <p className="break-all font-mono text-xs text-slate-500">{c.address}</p>
              {c.kind === "mcp" && (
                <p className="text-sm text-slate-600">
                  {c.auth_type === "oauth"
                    ? "Signs in on the app's own page after approval. Its tools then work for everyone."
                    : "Uses a key the requester saved. Its tools then work for everyone."}{" "}
                  Anything that changes something in the app still asks the advisor first.
                </p>
              )}
              {c.kind === "integration" && (
                <p className="text-sm text-slate-600">
                  Uses the sign-in details the requester saved; test it on the Integrations screen first. Its tools then
                  work for everyone. Anything that creates or changes a record still asks the advisor first.
                </p>
              )}
              {c.kind === "api" && (
                <ul className="space-y-1 rounded-md border border-slate-200 bg-slate-50 p-3 text-sm">
                  {c.actions.length === 0 && <li className="text-slate-500">No actions described yet.</li>}
                  {c.actions.map((a) => (
                    <li key={a.name}>
                      <span className="font-medium text-slate-900">{a.name}</span>{" "}
                      <span className="font-mono text-xs text-slate-500">
                        {a.method} {a.path}
                      </span>
                      {a.side_effect && <span className="ml-1 text-xs text-amber-900">· asks first</span>}
                    </li>
                  ))}
                </ul>
              )}
              {c.status === "declined" && c.review_note && (
                <p className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">Reviewer: {c.review_note}</p>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2 border-t border-slate-200 px-5 py-3">
              <Link className="btn-secondary" href={c.kind === "api" && !approver ? `/integrations/apis/${c.id}` : "/integrations"}>
                Open
              </Link>
              {approver && c.status === "pending" && mine(c.requested_by ?? "") && (
                <span className="text-sm text-slate-600">This is yours, so another approver needs to decide.</span>
              )}
              {approver && c.status === "pending" && !mine(c.requested_by ?? "") && (
                <form action={reviewConnection} className="flex flex-1 flex-wrap items-center gap-2">
                  <input type="hidden" name="kind" value={c.kind} />
                  <input type="hidden" name="id" value={c.id} />
                  <input name="note" className="input min-w-40 flex-1" placeholder="Note if declining" aria-label="Note" />
                  <button className="btn-secondary" name="decision" value="declined">
                    Decline
                  </button>
                  <button className="btn" name="decision" value="approved">
                    Approve
                  </button>
                </form>
              )}
            </div>
          </li>
        ))}

        {(sites ?? []).map((site) => (
          <li key={site.id} className="panel flex min-w-0 flex-col">
            <div className="panel-head flex-wrap justify-start gap-2 text-xs text-slate-500">
              <span className="eyebrow text-slate-700">Website</span>
              <StatusBadge status={site.status} />
              <span className="ml-auto text-slate-600">{who(site.profiles)}</span>
            </div>
            <div className="panel-body flex-1 space-y-3">
              <h2 className="font-display font-semibold text-white">{site.name}</h2>
              <p className="text-sm text-slate-600">
                Would be public at <span className="font-mono">/s/{site.slug}</span>
              </p>
              {site.review_note && site.status === "draft" && (
                <p className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">Reviewer: {site.review_note}</p>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2 border-t border-slate-200 px-5 py-3">
              <Link className="btn-secondary" href={`/sites/${site.id}`}>
                Open and preview
              </Link>
              {approver && site.status === "in_review" && mine(site.owner_id) && (
                <span className="text-sm text-slate-600">This is yours, so another approver needs to publish it.</span>
              )}
              {approver && site.status === "in_review" && !mine(site.owner_id) && (
                <form action={reviewSite} className="flex flex-1 flex-wrap items-center gap-2">
                  <input type="hidden" name="id" value={site.id} />
                  <input type="hidden" name="revision" value={site.revision} />
                  <input name="note" className="input min-w-40 flex-1" placeholder="Note if sending back" aria-label="Note" />
                  <button className="btn-secondary" name="intent" value="request-changes">
                    Send back
                  </button>
                  <button className="btn" name="intent" value="approve">
                    Approve and publish
                  </button>
                </form>
              )}
            </div>
          </li>
        ))}

        {(items ?? []).map((item) => (
          <li key={item.id} className="panel flex min-w-0 flex-col">
            <div className="panel-head flex-wrap justify-start gap-2 text-xs text-slate-500">
              <span className="eyebrow text-slate-700">{channelLabel(item.channel)}</span>
              <StatusBadge status={item.status} scheduledFor={item.scheduled_for} />
              {(item.campaigns as unknown as { name: string } | null)?.name && (
                <span>· {(item.campaigns as unknown as { name: string }).name}</span>
              )}
              <span className="ml-auto text-slate-600">{who(item.profiles)}</span>
            </div>
            <div className="panel-body flex-1 space-y-3">
              <h2 className="font-display font-semibold text-white">{item.title}</h2>
              {/* Shown in full: the reviewer approves exactly these words. */}
              <p className="max-h-72 overflow-y-auto whitespace-pre-wrap rounded-md border border-slate-200 bg-slate-50 p-3 text-sm leading-relaxed text-slate-900">
                {item.body}
              </p>
              {item.list_id && (
                <p className="text-sm font-medium text-slate-900">
                  Emails {(people.get(item.list_id) ?? 0).toLocaleString("en-US")} people on &quot;{(item.mailing_lists as unknown as { name: string } | null)?.name}&quot;. Open it to see how it looks.
                </p>
              )}
              <p className="text-xs text-slate-500">
                {item.scheduled_for
                  ? `Goes out ${when.format(new Date(item.scheduled_for))} ET once approved.`
                  : "No date set: once approved it waits until someone schedules or posts it."}
              </p>
              {item.review_note && item.status === "draft" && (
                <p className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">Reviewer: {item.review_note}</p>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2 border-t border-slate-200 px-5 py-3">
              <Link className="btn-secondary" href={`/library/${item.id}`}>
                Open
              </Link>
              {approver && item.status === "in_review" && mine(item.user_id) && (
                <span className="text-sm text-slate-600">This is yours, so another approver needs to sign it off.</span>
              )}
              {approver && item.status === "in_review" && !mine(item.user_id) && (
                <form action={reviewContent} className="flex flex-1 flex-wrap items-center gap-2">
                  <input type="hidden" name="id" value={item.id} />
                  <input type="hidden" name="revision" value={item.revision} />
                  <input name="note" className="input min-w-40 flex-1" placeholder="Note if sending back" aria-label="Note" />
                  <button className="btn-secondary" name="intent" value="request-changes">
                    Send back
                  </button>
                  <button className="btn" name="intent" value="approve">
                    Approve
                  </button>
                </form>
              )}
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
