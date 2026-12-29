import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Notice } from "@/components/notice";
import { requireProfile } from "@/lib/auth";
import { can } from "@/lib/policy";
import { addPeople, changeContact, deleteList } from "../../list-actions";

const PAGE = 50;
const STATUS: Record<string, string> = { subscribed: "Subscribed", unsubscribed: "Unsubscribed", bounced: "Address does not work", complained: "Marked as spam" };

type Contact = { id: string; email: string; first_name: string | null; last_name: string | null; status: string };

export default async function ListPage({ params, searchParams }: PageProps<"/lists/[id]">) {
  const { id } = await params;
  const query = await searchParams;
  const { supabase, profile } = await requireProfile();
  if (!can(profile, "lists.manage")) redirect("/");
  const isAdmin = can(profile, "users.manage");
  const { data: list } = await supabase.from("mailing_lists").select("id, name, description, provider, external_count").eq("id", id).maybeSingle();
  if (!list) notFound();
  const own = list.provider === "hub";
  const search = typeof query.q === "string" ? query.q.trim().slice(0, 100) : "";
  const page = Math.max(1, Number(query.page) || 1);

  let people: Contact[] = [];
  let total = list.external_count as number;
  let loadError: string | undefined;
  if (own) {
    let find = supabase
      .from("contacts")
      .select("id, email, first_name, last_name, status, mailing_list_members!inner(list_id)", { count: "exact" })
      .eq("mailing_list_members.list_id", id)
      .order("email")
      .range((page - 1) * PAGE, page * PAGE - 1);
    if (search) find = find.ilike("email", `%${search.replace(/[%_\\]/g, "\\$&")}%`);
    const { data, count, error } = await find;
    people = (data ?? []) as unknown as Contact[];
    total = count ?? 0;
    loadError = error?.message;
  }
  const pages = Math.max(1, Math.ceil(total / PAGE));
  const href = (n: number) => `/lists/${id}?${new URLSearchParams({ ...(search ? { q: search } : {}), page: String(n) })}`;

  return (
    <div className="space-y-6">
      <div>
        <Link href="/lists" className="text-sm text-slate-600 hover:text-brand">← All lists</Link>
        <h1 className="mt-2 text-2xl font-semibold text-brand">{list.name}</h1>
        {list.description && <p className="mt-1 text-sm text-slate-600">{list.description}</p>}
      </div>
      <Notice ok={query.ok} error={loadError ?? query.error} />

      {!own && (
        <p className="card text-sm text-slate-700">
          This is a Mailchimp audience with {total.toLocaleString("en-US")} subscribed. Add, remove and look up people in Mailchimp.
        </p>
      )}
      {own && (
        <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,360px)]">
          <section className="card space-y-3">
            <form className="flex flex-wrap gap-2">
              <input name="q" defaultValue={search} className="input min-w-40 flex-1" placeholder="Find an address" aria-label="Find an address" />
              <button className="btn-secondary">Find</button>
            </form>
            <p className="text-sm text-slate-600">{total.toLocaleString("en-US")} {total === 1 ? "person" : "people"}{search ? " found" : ""}</p>
            <ul className="divide-y divide-slate-200">
              {people.map((p) => (
                <li key={p.id} className="flex flex-wrap items-center gap-3 py-3">
                  <div className="min-w-48 flex-1">
                    <p className="break-all font-medium text-slate-900">{p.email}</p>
                    <p className="text-xs text-slate-500">{[[p.first_name, p.last_name].filter(Boolean).join(" "), STATUS[p.status] ?? p.status].filter(Boolean).join(" · ")}</p>
                  </div>
                  <form action={changeContact} className="flex flex-wrap gap-2">
                    <input type="hidden" name="list" value={id} />
                    <input type="hidden" name="contact" value={p.id} />
                    <button className="btn-secondary !py-1 !text-xs" name="intent" value="remove">Remove from list</button>
                    {p.status === "subscribed" && (
                      <>
                        <button className="btn-secondary !py-1 !text-xs" name="intent" value="unsubscribe">Unsubscribe</button>
                        <button className="btn-danger !py-1 !text-xs" name="intent" value="erase">Erase</button>
                      </>
                    )}
                    {p.status === "unsubscribed" && isAdmin && (
                      <button className="btn-secondary !py-1 !text-xs" name="intent" value="rejoin">They asked to rejoin</button>
                    )}
                  </form>
                </li>
              ))}
            </ul>
            {pages > 1 && (
              <p className="flex items-center gap-3 text-sm text-slate-600">
                {page > 1 && <Link className="underline" href={href(page - 1)}>Previous</Link>}
                Page {page} of {pages}
                {page < pages && <Link className="underline" href={href(page + 1)}>Next</Link>}
              </p>
            )}
            <p className="hint">Unsubscribe stops newsletters from every list. Erase deletes the person&apos;s details completely.</p>
          </section>

          <div className="space-y-6">
            <form action={addPeople} className="card space-y-3">
              <h2 className="font-semibold text-brand">Add people</h2>
              <input type="hidden" name="id" value={id} />
              <div>
                <label className="label" htmlFor="people">Paste addresses</label>
                <textarea id="people" name="people" className="input min-h-32" placeholder={"jo@example.org\nSam Lee <sam@example.org>"} />
              </div>
              <div>
                <label className="label" htmlFor="file">Or choose a CSV file</label>
                <input id="file" name="file" type="file" accept=".csv,.txt,text/csv,text/plain" className="input" />
                <p className="hint">Columns headed Email, First name and Last name. Other columns are ignored. Up to 5,000 people at a time.</p>
              </div>
              <div>
                <label className="label" htmlFor="consent">How did they agree?</label>
                <input id="consent" name="consent" className="input" required minLength={3} maxLength={300} placeholder="e.g. Signed up at the March workshop" />
              </div>
              <label className="flex items-start gap-2 text-sm text-slate-700">
                <input type="checkbox" name="agreed" required className="mt-1" />
                These people agreed to get emails from SAVI. Bought or borrowed lists are not allowed.
              </label>
              <button className="btn">Add people</button>
            </form>
          </div>
        </div>
      )}

      <form action={deleteList} className="card flex flex-wrap items-center gap-3 text-sm text-slate-700">
        <input type="hidden" name="id" value={id} />
        <label className="flex items-center gap-2">
          <input type="checkbox" name="confirm" value="yes" />
          {own ? "Delete this list. The people stay in the hub, but not on this list." : "Take this audience out of the hub. Nothing changes in Mailchimp."}
        </label>
        <button className="btn-danger ml-auto">Delete list</button>
      </form>
    </div>
  );
}
