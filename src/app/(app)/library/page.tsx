import Link from "next/link";
import { StatusBadge } from "@/components/status-badge";
import { requireProfile } from "@/lib/auth";
import { CHANNELS, STATUSES, STATUS_LABELS, channelLabel } from "@/lib/channels";
import { can } from "@/lib/policy";

type Row = {
  id: string;
  user_id: string;
  channel: string;
  title: string;
  body: string;
  status: string;
  scheduled_for: string | null;
  created_at: string;
  profiles: { full_name: string | null; email: string } | null;
};

const date = new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeZone: "America/New_York" });
const dateTime = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
  timeZone: "America/New_York",
  timeZoneName: "short",
});

export default async function LibraryPage({ searchParams }: PageProps<"/library">) {
  const { supabase, profile } = await requireProfile();
  const params = await searchParams;
  const status = typeof params.status === "string" ? params.status : "";
  const channel = typeof params.channel === "string" ? params.channel : "";

  let query = supabase
    .from("content_items")
    .select("id, user_id, channel, title, body, status, scheduled_for, created_at, profiles!content_items_user_id_fkey(full_name, email)")
    .order("created_at", { ascending: false })
    .limit(200);
  if (status) query = query.eq("status", status);
  if (channel) query = query.eq("channel", channel);

  const { data, error } = await query;
  const rows = (data ?? []) as unknown as Row[];

  const filterHref = (next: { status?: string; channel?: string }) => {
    const search = new URLSearchParams();
    const merged = { status, channel, ...next };
    if (merged.status) search.set("status", merged.status);
    if (merged.channel) search.set("channel", merged.channel);
    const qs = search.toString();
    return qs ? `/library?${qs}` : "/library";
  };

  const pill = (active: boolean) =>
    `rounded-full px-3 py-1 text-xs font-medium ${
      active ? "bg-white text-[#04235c]" : "bg-surface text-slate-600 border border-slate-200 hover:bg-slate-100"
    }`;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold text-brand">Library</h1>
          <p className="mt-1 text-sm text-slate-600">
            {can(profile, "content.viewAll")
              ? "Content saved by every advisor."
              : "Everything you have saved."}
          </p>
        </div>
        <Link className="btn" href="/create">
          New content
        </Link>
      </div>

      <div className="space-y-2">
        <div className="flex flex-wrap gap-2">
          <Link className={pill(!status)} href={filterHref({ status: "" })}>
            All statuses
          </Link>
          {STATUSES.map((s) => (
            <Link key={s} className={pill(status === s)} href={filterHref({ status: s })}>
              {STATUS_LABELS[s]}
            </Link>
          ))}
        </div>
        <div className="flex flex-wrap gap-2">
          <Link className={pill(!channel)} href={filterHref({ channel: "" })}>
            All channels
          </Link>
          {CHANNELS.map((c) => (
            <Link key={c.id} className={pill(channel === c.id)} href={filterHref({ channel: c.id })}>
              {c.label}
            </Link>
          ))}
        </div>
      </div>

      {error && (
        <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">
          {error.message}
        </p>
      )}

      {rows.length === 0 ? (
        <div className="card py-12 text-center text-sm text-slate-500">
          Nothing here yet. Create a draft and save it to see it in the library.
        </div>
      ) : (
        <ul className="space-y-3">
          {rows.map((row) => (
            <li key={row.id}>
              <Link
                href={`/library/${row.id}`}
                className="card block transition-shadow hover:shadow-md"
              >
                <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                  <span className="font-medium text-brand">{channelLabel(row.channel)}</span>
                  <StatusBadge status={row.status} scheduledFor={row.scheduled_for} />
                  {row.status === "approved" && row.scheduled_for && (
                    <span>for {dateTime.format(new Date(row.scheduled_for))}</span>
                  )}
                  <span className="ml-auto">
                    {can(profile, "content.viewAll") && row.user_id !== profile.id && (
                      <>{row.profiles?.full_name || row.profiles?.email} · </>
                    )}
                    {date.format(new Date(row.created_at))}
                  </span>
                </div>
                <h2 className="mt-2 font-medium text-slate-900">{row.title}</h2>
                <p className="mt-1 line-clamp-2 text-sm text-slate-600">{row.body}</p>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
