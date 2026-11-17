import Link from "next/link";
import { notFound } from "next/navigation";
import { Notice } from "@/components/notice";
import { PlanButton } from "@/components/plan-button";
import { StatusBadge } from "@/components/status-badge";
import { requireProfile } from "@/lib/auth";
import { channelLabel } from "@/lib/channels";
import { can } from "@/lib/policy";
import { submitCampaignDrafts, updateCampaign } from "../../campaign-actions";

const when = new Intl.DateTimeFormat("en-US", {
  weekday: "short",
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
  timeZone: "America/New_York",
});
const day = new Intl.DateTimeFormat("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });

export default async function CampaignPage({ params, searchParams }: PageProps<"/campaigns/[id]">) {
  const { id } = await params;
  const { ok, error } = await searchParams;
  const { supabase, profile } = await requireProfile();

  const { data: campaign } = await supabase.from("campaigns").select("*").eq("id", id).maybeSingle();
  if (!campaign) notFound();
  const { data: pieces } = await supabase
    .from("content_items")
    .select("id, user_id, channel, title, body, status, scheduled_for, review_note")
    .eq("campaign_id", id)
    .order("scheduled_for", { ascending: true, nullsFirst: false });
  const { data: sites } = await supabase.from("sites").select("id, name, status").eq("campaign_id", id);

  // Adding pieces is open to the owner and to oversight roles; changing or deleting the campaign itself is not.
  const canContribute = campaign.owner_id === profile.id || can(profile, "content.viewAll");
  const canEdit = can(profile, "campaigns.edit", { ownerId: campaign.owner_id });
  const myDrafts = (pieces ?? []).filter((p) => p.user_id === profile.id && p.status === "draft").length;
  const counts = (status: string) => (pieces ?? []).filter((p) => p.status === status).length;

  return (
    <div className="space-y-4">
      <Link href="/campaigns" className="text-sm text-slate-600 hover:text-brand">
        ← All campaigns
      </Link>
      <Notice ok={ok} error={error} />

      <div className="grid gap-4 lg:grid-cols-[minmax(0,360px)_minmax(0,1fr)]">
        <aside className="card h-fit space-y-4">
          <div>
            <h1 className="text-xl font-semibold text-brand">{campaign.name}</h1>
            {campaign.automation_id && (
              <p className="mt-1 text-xs text-slate-500">
                Created by an{" "}
                <Link href="/automations" className="underline">
                  automation
                </Link>
              </p>
            )}
            <p className="mt-1 text-xs text-slate-500">
              <span className="capitalize">{campaign.status}</span>
              {campaign.start_date && ` · ${day.format(new Date(campaign.start_date))}`}
              {campaign.end_date && ` to ${day.format(new Date(campaign.end_date))}`}
            </p>
          </div>
          {[
            ["Goal", campaign.goal],
            ["Audience", campaign.audience],
            ["Key message", campaign.key_message],
            ["Channels", (campaign.channels as string[]).map(channelLabel).join(", ")],
          ].map(
            ([label, value]) =>
              value && (
                <div key={label}>
                  <p className="text-xs font-medium uppercase tracking-wide text-slate-500">{label}</p>
                  <p className="whitespace-pre-wrap text-sm text-slate-800">{value}</p>
                </div>
              ),
          )}
          <dl className="grid grid-cols-4 gap-2 border-t border-slate-200 pt-3 text-center">
            {[
              ["Drafts", counts("draft")],
              ["Waiting", counts("in_review")],
              ["Approved", counts("approved")],
              ["Posted", counts("posted")],
            ].map(([label, value]) => (
              <div key={label}>
                <dd className="text-lg font-semibold text-slate-900">{value}</dd>
                <dt className="text-xs text-slate-500">{label}</dt>
              </div>
            ))}
          </dl>
          {canContribute && (
            <div className="space-y-3 border-t border-slate-200 pt-3">
              <PlanButton campaignId={campaign.id} hasPieces={Boolean(pieces?.length)} />
              <div className="flex flex-wrap gap-2">
                <Link className="btn-secondary" href={`/create?campaign=${campaign.id}`}>
                  Write a piece
                </Link>
                <Link className="btn-secondary" href={`/sites?campaign=${campaign.id}`}>
                  Build a page
                </Link>
              </div>
              {canEdit && (
                <form action={updateCampaign} className="flex flex-wrap gap-2">
                  <input type="hidden" name="id" value={campaign.id} />
                  {campaign.status !== "active" && (
                    <button className="btn-secondary" name="intent" value="active">
                      Mark active
                    </button>
                  )}
                  {campaign.status !== "done" && (
                    <button className="btn-secondary" name="intent" value="done">
                      Mark done
                    </button>
                  )}
                  <button className="btn-danger ml-auto" name="intent" value="delete">
                    Delete
                  </button>
                </form>
              )}
            </div>
          )}
        </aside>

        <section className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-semibold text-brand">Pieces</h2>
            {myDrafts > 0 && (
              <form action={submitCampaignDrafts}>
                <input type="hidden" name="id" value={campaign.id} />
                <button className="btn">Send my {myDrafts} draft{myDrafts === 1 ? "" : "s"} for approval</button>
              </form>
            )}
          </div>
          {!pieces?.length && !sites?.length ? (
            <div className="card py-10 text-center text-sm text-slate-500">
              Nothing yet. Let the AI plan the campaign, or write a piece yourself.
            </div>
          ) : (
            <ul className="space-y-3">
              {(sites ?? []).map((site) => (
                <li key={site.id}>
                  <Link href={`/sites/${site.id}`} className="card block transition-shadow hover:shadow-md">
                    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                      <span className="font-medium text-brand">Web page</span>
                      <StatusBadge status={site.status} />
                    </div>
                    <h3 className="mt-1 font-medium text-slate-900">{site.name}</h3>
                  </Link>
                </li>
              ))}
              {(pieces ?? []).map((piece) => (
                <li key={piece.id}>
                  <Link href={`/library/${piece.id}`} className="card block transition-shadow hover:shadow-md">
                    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                      <span className="font-medium text-brand">{channelLabel(piece.channel)}</span>
                      <StatusBadge status={piece.status} scheduledFor={piece.scheduled_for} />
                      {piece.scheduled_for && <span className="ml-auto">{when.format(new Date(piece.scheduled_for))} ET</span>}
                    </div>
                    <h3 className="mt-1 font-medium text-slate-900">{piece.title}</h3>
                    <p className="mt-1 line-clamp-2 text-sm text-slate-600">{piece.body}</p>
                    {piece.review_note && piece.status === "draft" && (
                      <p className="mt-2 rounded bg-amber-50 px-2 py-1 text-xs text-amber-900">Reviewer: {piece.review_note}</p>
                    )}
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
