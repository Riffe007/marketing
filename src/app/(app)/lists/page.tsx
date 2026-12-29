import Link from "next/link";
import { redirect } from "next/navigation";
import { Notice } from "@/components/notice";
import { requireProfile } from "@/lib/auth";
import { newsletterSender } from "@/lib/newsletters/send";
import { TRACKING_SECRET } from "@/lib/newsletters/tracking";
import { can } from "@/lib/policy";
import { getSecret } from "@/lib/secrets";
import { createAdminClient } from "@/lib/supabase/admin";
import { bringOptOuts, createList, refreshMailchimp, turnOnReports } from "../list-actions";

/** Bringing opt-outs over from a large Mailchimp account takes a while. */
export const maxDuration = 300;

export default async function ListsPage({ searchParams }: PageProps<"/lists">) {
  const { supabase, profile } = await requireProfile();
  if (!can(profile, "lists.manage")) redirect("/");
  const { ok, error } = await searchParams;
  const admin = createAdminClient();
  const isAdmin = can(profile, "integrations.manage");
  const [{ data: lists, error: loadError }, { data: counts }, { data: connected }, sender, reports] = await Promise.all([
    supabase.from("mailing_lists").select("id, name, description, provider").order("name"),
    supabase.rpc("mailing_list_counts"),
    supabase.rpc("connected_integrations"),
    admin ? newsletterSender(admin) : "The server is missing its service key.",
    isAdmin ? getSecret(TRACKING_SECRET) : null,
  ]);
  const reach = new Map(((counts ?? []) as { list_id: string; subscribed: number; total: number }[]).map((c) => [c.list_id, c]));
  const mailchimp = ((connected ?? []) as (string | { id: string })[]).some((c) => (typeof c === "string" ? c : c.id) === "mailchimp");
  const hasOwn = (lists ?? []).some((l) => l.provider === "hub");

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-brand">Mailing lists</h1>
        <p className="mt-1 max-w-2xl text-sm text-slate-600">
          Who SAVI&apos;s newsletters go to. Write an email or newsletter in Content studio, open it in the Library and choose a list. It goes out at its time, once approved.
        </p>
      </div>
      <Notice ok={ok} error={loadError?.message ?? error} />

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,360px)]">
        <section className="card">
          <h2 className="font-semibold text-brand">Lists</h2>
          {!lists?.length && <p className="mt-3 text-sm text-slate-500">No lists yet. Connect Mailchimp to use its audiences, or make a list here.</p>}
          <ul className="mt-3 divide-y divide-slate-200">
            {(lists ?? []).map((list) => {
              const count = reach.get(list.id);
              return (
                <li key={list.id} className="flex flex-wrap items-center gap-3 py-3">
                  <div className="min-w-48 flex-1">
                    <Link href={`/lists/${list.id}`} className="font-medium text-slate-900 underline-offset-2 hover:underline">
                      {list.name}
                    </Link>
                    {list.description && <p className="text-sm text-slate-600">{list.description}</p>}
                  </div>
                  <span className="text-sm text-slate-600">{(count?.subscribed ?? 0).toLocaleString("en-US")} subscribed</span>
                  <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-700">{list.provider === "mailchimp" ? "Mailchimp" : "In the hub"}</span>
                </li>
              );
            })}
          </ul>
        </section>

        <div className="space-y-6">
          <section className="card space-y-3 text-sm text-slate-700">
            <h2 className="font-semibold text-brand">Mailchimp</h2>
            {mailchimp ? (
              <form action={refreshMailchimp} className="space-y-3">
                <p>Connected. Add and remove people in Mailchimp; the hub sends to its audiences without copying subscribers.</p>
                <button className="btn-secondary">Refresh audiences</button>
                {isAdmin && (
                  <div className="space-y-2 border-t border-slate-200 pt-3">
                    <p>Moving away from Mailchimp? First bring over everyone who unsubscribed, so the hub never emails them.</p>
                    <button className="btn-secondary" formAction={bringOptOuts}>
                      Bring over unsubscribed people
                    </button>
                  </div>
                )}
              </form>
            ) : (
              <p>
                If SAVI already uses Mailchimp, {isAdmin ? <Link href="/integrations" className="underline">connect it under Integrations</Link> : "ask an admin to connect it"} and its audiences appear here.
              </p>
            )}
          </section>
          <form action={createList} className="card space-y-3">
            <h2 className="font-semibold text-brand">New list in the hub</h2>
            <p className="text-sm text-slate-600">For lists that are not in Mailchimp. These are sent through Resend.</p>
            <div>
              <label className="label" htmlFor="list-name">Name</label>
              <input id="list-name" name="name" className="input" required maxLength={120} placeholder="e.g. Monthly newsletter" />
              <p className="hint">Subscribers see this name at the bottom of each email.</p>
            </div>
            <div>
              <label className="label" htmlFor="list-description">What it is for (optional)</label>
              <input id="list-description" name="description" className="input" maxLength={500} />
            </div>
            <button className="btn">Create list</button>
          </form>
          {hasOwn && typeof sender === "string" && <p className="rounded-md border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">Lists in the hub cannot be sent to yet. {sender}</p>}
          {isAdmin && typeof sender !== "string" && (
            <section className="card space-y-3 text-sm text-slate-700">
              <h2 className="font-semibold text-brand">Delivery reports</h2>
              {reports ? (
                <p>On. Bounced addresses are taken off automatically, and results appear in Analytics.</p>
              ) : (
                <form action={turnOnReports} className="space-y-3">
                  <p>Have Resend tell the hub about bounces, complaints, opens and clicks. Turn this on before the first newsletter.</p>
                  <button className="btn-secondary">Turn on reports</button>
                </form>
              )}
            </section>
          )}
        </div>
      </div>
    </div>
  );
}
