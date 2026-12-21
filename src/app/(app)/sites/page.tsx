import Link from "next/link";
import { Notice } from "@/components/notice";
import { StatusBadge } from "@/components/status-badge";
import { requireProfile } from "@/lib/auth";
import { createSite } from "../site-actions";

export default async function SitesPage({ searchParams }: PageProps<"/sites">) {
  const { supabase } = await requireProfile();
  const { ok, error, campaign } = await searchParams;
  const { data: sites } = await supabase
    .from("sites")
    .select("id, name, slug, status, published_at, updated_at, profiles!sites_owner_id_fkey(full_name, email)")
    .order("updated_at", { ascending: false });

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-semibold text-brand">Landing pages</h1>
        <p className="mt-1 max-w-3xl text-sm text-slate-600">
          Describe a page and the AI builds it. Add your own pictures and videos, change it by
          asking or by clicking on the page, and publish it once it is approved.
        </p>
      </div>
      <Notice ok={ok} error={error} />

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,400px)]">
        {sites?.length ? (
          <ul className="grid h-fit gap-4 sm:grid-cols-2">
            {sites.map((site) => (
              <li key={site.id} className="card flex flex-col gap-2">
                <div className="flex items-start justify-between gap-2">
                  <h2 className="font-semibold text-slate-900">{site.name}</h2>
                  <StatusBadge status={site.status} />
                </div>
                <p className="font-mono text-xs text-slate-500">/s/{site.slug}</p>
                <p className="text-xs text-slate-500">
                  By {(site.profiles as unknown as { full_name: string | null; email: string } | null)?.full_name ??
                    (site.profiles as unknown as { email: string } | null)?.email}
                </p>
                <div className="mt-auto flex gap-2 pt-2">
                  <Link className="btn" href={`/sites/${site.id}`}>
                    Open builder
                  </Link>
                  {site.published_at && (
                    <a className="btn-secondary" href={`/s/${site.slug}`} target="_blank" rel="noreferrer">
                      View live
                    </a>
                  )}
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <div className="card flex min-h-48 items-center justify-center text-center text-sm text-slate-500">
            No pages yet. Describe one on the right to get started.
          </div>
        )}

        <form action={createSite} className="card h-fit space-y-4">
          <h2 className="font-semibold text-brand">New page</h2>
          {typeof campaign === "string" && <input type="hidden" name="campaign_id" value={campaign} />}
          <div>
            <label className="label" htmlFor="name">
              Name
            </label>
            <input id="name" name="name" className="input" placeholder="e.g. November resume workshop" required />
            <p className="hint">Also used for the page&apos;s web address.</p>
          </div>
          <div>
            <label className="label" htmlFor="brief">
              Describe the page
            </label>
            <textarea
              id="brief"
              name="brief"
              className="input min-h-40"
              placeholder="e.g. A sign-up page for our free resume workshop on November 14 at the downtown office. Explain who it is for, what they will leave with, and link the button to https://…"
              required
            />
            <p className="hint">Include the facts you want on it: dates, place, the link the button should go to.</p>
          </div>
          <button className="btn w-full">Build this page</button>
        </form>
      </div>
    </div>
  );
}
