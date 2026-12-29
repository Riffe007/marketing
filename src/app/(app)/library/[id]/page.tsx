import Link from "next/link";
import { notFound } from "next/navigation";
import { requireProfile } from "@/lib/auth";
import { channelLabel } from "@/lib/channels";
import { Notice } from "@/components/notice";
import { ResultsForm } from "@/components/results-form";
import { StatusBadge } from "@/components/status-badge";
import { signedUrl } from "@/lib/media";
import { googleAccount } from "@/lib/google";
import { renderNewsletter } from "@/lib/newsletters/render";
import { can } from "@/lib/policy";
import { createAdminClient } from "@/lib/supabase/admin";
import { Editor } from "./editor";

const versionDate = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
  timeZone: "America/New_York",
});

export default async function ContentPage({ params, searchParams }: PageProps<"/library/[id]">) {
  const { id } = await params;
  const { ok, error } = await searchParams;
  const { supabase, profile } = await requireProfile();

  const { data: item } = await supabase
    .from("content_items")
    .select("id, user_id, channel, title, body, status, scheduled_for, topic, review_note, revision, publish_result, list_id, send_started_at, campaign_id, campaigns(name), content_metrics(*), media_items(storage_path, prompt)")
    .eq("id", id)
    .maybeSingle();
  if (!item) notFound();
  const { data: othersCanApprove } = await supabase.rpc("other_approver_exists");
  const isOwner = item.user_id === profile.id;
  const isEmail = item.channel === "email" || item.channel === "newsletter";
  const [{ data: lists }, { data: counts }, { data: progress }] = isEmail
    ? await Promise.all([
        supabase.from("mailing_lists").select("id, name").order("name"),
        supabase.rpc("mailing_list_counts"),
        supabase.rpc("newsletter_progress", { item: id }),
      ])
    : [{ data: null }, { data: null }, { data: null }];
  const people = new Map(((counts ?? []) as { list_id: string; subscribed: number }[]).map((c) => [c.list_id, Number(c.subscribed)]));
  const sent = (progress as { recipients: number; waiting: number; sent: number; bounced: number; opened: number; clicked: number; unsubscribed: number }[] | null)?.[0];
  const mayApprove = can(profile, "content.approve") && !(isOwner && othersCanApprove);
  const { data: versions } = await supabase
    .from("content_versions")
    .select("id, at, status, title, body, profiles(full_name, email)")
    .eq("content_item_id", id)
    .order("at", { ascending: false })
    .limit(30);
  // A one-to-one join comes back as an object, or as a one-item list on older API versions.
  const metrics = (Array.isArray(item.content_metrics) ? item.content_metrics[0] : item.content_metrics) ?? null;
  // The attached image. Reading the row above already proved this person may see it (row-level
  // security); the file is stored under its creator, so the link is signed with the service role.
  const image = item.media_items as unknown as { storage_path: string | null; prompt: string } | null;
  const imageUrl = image?.storage_path ? await signedUrl(createAdminClient() ?? supabase, image.storage_path) : null;

  const preview = isEmail
    ? renderNewsletter({
        piece: item, imageUrl, imageAlt: item.title, firstName: "Sam",
        reason: "Why they are receiving it goes here.", address: "SAVI's mailing address goes here.", unsubscribeUrl: "#",
      })
    : null;

  return (
    <div className="mx-auto max-w-5xl space-y-4">
      <Link href="/library" className="text-sm text-slate-600 hover:text-brand">
        ← Back to library
      </Link>
      <div>
        <p className="text-sm font-medium text-accent">{channelLabel(item.channel)}</p>
        {item.campaign_id && (
          <p className="mt-1 text-sm text-slate-600">
            Campaign:{" "}
            <Link href={`/campaigns/${item.campaign_id}`} className="underline">
              {(item.campaigns as unknown as { name: string } | null)?.name}
            </Link>
          </p>
        )}
        {item.topic && <p className="mt-1 text-sm text-slate-600">Topic: {item.topic}</p>}
      </div>
      {imageUrl && (
        <figure className="card space-y-2">
          {/* Signed storage addresses are not known to next/image. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={imageUrl} alt={image?.prompt ?? "Image for this piece"} className="max-h-[28rem] rounded-lg" />
          <figcaption className="flex flex-wrap items-center gap-3 text-xs text-slate-500">
            <span>Image for this piece</span>
            <a href={imageUrl} download className="underline">
              Download
            </a>
          </figcaption>
        </figure>
      )}
      <Editor
        key={`${item.status}-${item.scheduled_for}-${item.list_id}`}
        item={item}
        isOwner={isOwner}
        canApprove={mayApprove}
        googleDocs={Boolean(await googleAccount())}
        lists={isEmail ? (lists ?? []).map((l) => ({ ...l, people: people.get(l.id) ?? 0 })) : undefined}
      />
      {sent && sent.recipients > 0 && (
        <p className="card text-sm text-slate-700">
          {sent.sent} of {sent.recipients} sent{sent.waiting ? `, ${sent.waiting} to go` : ""}. {sent.bounced} bounced, {sent.opened} opened, {sent.clicked} clicked, {sent.unsubscribed} unsubscribed.
        </p>
      )}
      {preview && (
        <details className="card text-sm" open={item.status === "in_review"}>
          <summary className="cursor-pointer font-semibold text-brand">How the email looks</summary>
          <p className="mt-1 text-slate-600">Subject: {preview.subject}. This is the last saved version.</p>
          <iframe title="Email preview" sandbox="" srcDoc={preview.html} className="mt-3 h-[36rem] w-full rounded-md border border-slate-200 bg-white" />
        </details>
      )}
      <Notice ok={ok} error={error} />
      {versions && versions.length > 1 && (
        <details className="card text-sm">
          <summary className="cursor-pointer font-semibold text-brand">History ({versions.length} versions)</summary>
          <p className="mt-1 text-slate-600">Exactly what this piece said at each step, including when it was approved.</p>
          <ul className="mt-3 space-y-3">
            {versions.map((v) => {
              const person = v.profiles as unknown as { full_name: string | null; email: string } | null;
              return (
                <li key={v.id} className="border-t border-slate-200 pt-3">
                  <p className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                    <StatusBadge status={v.status} />
                    {versionDate.format(new Date(v.at))} ET · {person?.full_name ?? person?.email ?? "The scheduler"}
                  </p>
                  <p className="mt-1 font-medium text-slate-900">{v.title}</p>
                  <p className="mt-1 max-h-40 overflow-y-auto whitespace-pre-wrap text-slate-700">{v.body}</p>
                </li>
              );
            })}
          </ul>
        </details>
      )}
      {item.status === "posted" && (
        <ResultsForm
          contentId={item.id}
          channel={item.channel}
          metrics={metrics}
          source={metrics?.source}
          canEdit={item.user_id === profile.id || can(profile, "content.approve")}
        />
      )}
    </div>
  );
}
