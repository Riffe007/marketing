import Link from "next/link";
import { Notice } from "@/components/notice";
import { requireProfile } from "@/lib/auth";
import { AUDIENCES, CHANNELS } from "@/lib/channels";
import { createCampaign } from "../campaign-actions";

const day = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
const range = (start: string | null, end: string | null) =>
  start ? `${day.format(new Date(start))}${end ? ` – ${day.format(new Date(end))}` : ""}` : "No dates yet";

const STATUS_STYLE: Record<string, string> = {
  planning: "bg-slate-100 text-slate-700",
  active: "bg-emerald-100 text-emerald-800",
  done: "bg-blue-100 text-blue-800",
};

export default async function CampaignsPage({ searchParams }: PageProps<"/campaigns">) {
  const { supabase } = await requireProfile();
  const { ok, error } = await searchParams;
  const { data: campaigns } = await supabase
    .from("campaigns")
    .select("id, name, goal, status, start_date, end_date, channels, content_items(count)")
    .order("created_at", { ascending: false });

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-semibold text-brand">Campaigns</h1>
        <p className="mt-1 text-sm text-slate-600">
          A campaign groups every post, email and page made for one goal, and plans when each goes out.
        </p>
      </div>
      <Notice ok={ok} error={error} />

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,400px)]">
        {campaigns?.length ? (
          <ul className="grid h-fit gap-4 sm:grid-cols-2">
            {campaigns.map((c) => (
              <li key={c.id}>
                <Link href={`/campaigns/${c.id}`} className="card block h-full transition-shadow hover:shadow-md">
                  <div className="flex items-start justify-between gap-2">
                    <h2 className="font-semibold text-slate-900">{c.name}</h2>
                    <span className={`rounded-full px-2 py-0.5 text-xs font-medium capitalize ${STATUS_STYLE[c.status]}`}>
                      {c.status}
                    </span>
                  </div>
                  {c.goal && <p className="mt-1 line-clamp-2 text-sm text-slate-600">{c.goal}</p>}
                  <p className="mt-2 text-xs text-slate-500">
                    {range(c.start_date, c.end_date)} ·{" "}
                    {(c.content_items as unknown as { count: number }[])[0]?.count ?? 0} pieces
                  </p>
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <div className="card flex min-h-48 items-center justify-center text-center text-sm text-slate-500">
            No campaigns yet. Describe one on the right and the AI can plan and draft it for you.
          </div>
        )}

        <form action={createCampaign} className="card h-fit space-y-4">
          <h2 className="font-semibold text-brand">New campaign</h2>
          <div>
            <label className="label" htmlFor="name">
              Name
            </label>
            <input id="name" name="name" className="input" placeholder="e.g. November resume workshop" required />
          </div>
          <div>
            <label className="label" htmlFor="goal">
              Goal
            </label>
            <textarea
              id="goal"
              name="goal"
              className="input min-h-16"
              placeholder="e.g. Fill 40 seats at the November 14 workshop"
            />
          </div>
          <div>
            <label className="label" htmlFor="key_message">
              Key message and facts
            </label>
            <textarea
              id="key_message"
              name="key_message"
              className="input min-h-20"
              placeholder="What people should know: dates, place, who it is for, how to sign up."
            />
          </div>
          <div>
            <label className="label" htmlFor="audience">
              Audience
            </label>
            <select id="audience" name="audience" className="input">
              {AUDIENCES.map((a) => (
                <option key={a}>{a}</option>
              ))}
            </select>
          </div>
          <fieldset>
            <legend className="label">Channels</legend>
            <div className="grid grid-cols-2 gap-2">
              {CHANNELS.map((channel) => (
                <label
                  key={channel.id}
                  className="flex cursor-pointer items-center gap-2 rounded-md border border-slate-200 px-2.5 py-2 text-sm has-checked:border-brand has-checked:bg-brand/5"
                >
                  <input
                    type="checkbox"
                    name="channels"
                    value={channel.id}
                    defaultChecked={["linkedin", "facebook", "email"].includes(channel.id)}
                    className="accent-brand"
                  />
                  {channel.label}
                </label>
              ))}
            </div>
          </fieldset>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="label" htmlFor="start_date">
                Starts
              </label>
              <input id="start_date" name="start_date" type="date" className="input" />
            </div>
            <div>
              <label className="label" htmlFor="end_date">
                Ends
              </label>
              <input id="end_date" name="end_date" type="date" className="input" />
            </div>
          </div>
          <button className="btn w-full">Create campaign</button>
        </form>
      </div>
    </div>
  );
}
