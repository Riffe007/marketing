import Link from "next/link";
import { Notice } from "@/components/notice";
import { StatusBadge } from "@/components/status-badge";
import { requireProfile } from "@/lib/auth";
import { channelLabel } from "@/lib/channels";
import { can } from "@/lib/policy";
import { reviewContent } from "../campaign-actions";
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
    .select("id, user_id, channel, title, body, status, scheduled_for, submitted_at, review_note, campaigns(name), profiles!content_items_user_id_fkey(full_name, email)")
    .order("submitted_at", { ascending: true });
  contentQuery = approver
    ? contentQuery.eq("status", "in_review")
    : contentQuery.eq("user_id", profile.id).or("status.eq.in_review,and(status.eq.draft,review_note.not.is.null)");
  let siteQuery = supabase
    .from("sites")
    .select("id, owner_id, name, slug, status, review_note, updated_at, profiles!sites_owner_id_fkey(full_name, email)")
    .order("updated_at");
  siteQuery = approver
    ? siteQuery.eq("status", "in_review")
    : siteQuery.eq("owner_id", profile.id).or("status.eq.in_review,and(status.eq.draft,review_note.not.is.null)");

  const [{ data: items, error: itemsError }, { data: sites, error: sitesError }] = await Promise.all([
    contentQuery,
    siteQuery,
  ]);
  const loadError = itemsError?.message ?? sitesError?.message;
  const empty = !items?.length && !sites?.length;

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-semibold text-brand">Approvals</h1>
        <p className="mt-1 max-w-3xl text-sm text-slate-600">
          {approver
            ? "Everything waiting for your sign-off. Nothing is posted, sent or published until it is approved here."
            : "What you have sent for approval, and anything sent back to you with a note."}
        </p>
      </div>
      <Notice ok={ok} error={loadError ?? error} />

      {empty && !loadError && (
        <div className="card py-12 text-center text-sm text-slate-500">
          {approver ? "Nothing is waiting for approval." : "You have nothing waiting for approval."}
        </div>
      )}

      <ul className="grid gap-4 xl:grid-cols-2">
        {(sites ?? []).map((site) => (
          <li key={site.id} className="card space-y-3">
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
              <span className="font-medium text-brand">Website</span>
              <StatusBadge status={site.status} />
              <span className="ml-auto">{who(site.profiles)}</span>
            </div>
            <h2 className="font-semibold text-slate-900">{site.name}</h2>
            <p className="text-sm text-slate-600">
              Would be public at <span className="font-mono">/s/{site.slug}</span>
            </p>
            {site.review_note && site.status === "draft" && (
              <p className="rounded bg-amber-50 px-3 py-2 text-sm text-amber-900">Reviewer: {site.review_note}</p>
            )}
            <div className="flex flex-wrap items-center gap-2 border-t border-slate-200 pt-3">
              <Link className="btn-secondary" href={`/sites/${site.id}`}>
                Open and preview
              </Link>
              {approver && site.status === "in_review" && mine(site.owner_id) && (
                <span className="text-sm text-slate-600">This is yours, so another approver needs to publish it.</span>
              )}
              {approver && site.status === "in_review" && !mine(site.owner_id) && (
                <form action={reviewSite} className="flex flex-1 flex-wrap items-center gap-2">
                  <input type="hidden" name="id" value={site.id} />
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
          <li key={item.id} className="card space-y-3">
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
              <span className="font-medium text-brand">{channelLabel(item.channel)}</span>
              <StatusBadge status={item.status} scheduledFor={item.scheduled_for} />
              {(item.campaigns as unknown as { name: string } | null)?.name && (
                <span>· {(item.campaigns as unknown as { name: string }).name}</span>
              )}
              <span className="ml-auto">{who(item.profiles)}</span>
            </div>
            <h2 className="font-semibold text-slate-900">{item.title}</h2>
            {/* Shown in full: the reviewer approves exactly these words. */}
            <p className="max-h-72 overflow-y-auto whitespace-pre-wrap rounded-md border border-slate-200 bg-slate-50 p-3 text-sm leading-relaxed text-slate-900">
              {item.body}
            </p>
            <p className="text-xs text-slate-500">
              {item.scheduled_for
                ? `Goes out ${when.format(new Date(item.scheduled_for))} ET once approved.`
                : "No date set: once approved it waits until someone schedules or posts it."}
            </p>
            {item.review_note && item.status === "draft" && (
              <p className="rounded bg-amber-50 px-3 py-2 text-sm text-amber-900">Reviewer: {item.review_note}</p>
            )}
            <div className="flex flex-wrap items-center gap-2 border-t border-slate-200 pt-3">
              <Link className="btn-secondary" href={`/library/${item.id}`}>
                Open
              </Link>
              {approver && item.status === "in_review" && mine(item.user_id) && (
                <span className="text-sm text-slate-600">This is yours, so another approver needs to sign it off.</span>
              )}
              {approver && item.status === "in_review" && !mine(item.user_id) && (
                <form action={reviewContent} className="flex flex-1 flex-wrap items-center gap-2">
                  <input type="hidden" name="id" value={item.id} />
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
