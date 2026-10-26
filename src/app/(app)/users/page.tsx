import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { Notice } from "@/components/notice";
import { requireProfile } from "@/lib/auth";
import { ROLES, ROLE_LABELS, can, type Role } from "@/lib/policy";
import { inviteUser, revokeInvite, updateUser } from "../user-actions";

const day = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "America/New_York" });

const ROLE_HELP: Record<string, string> = {
  advisor: "Creates content, campaigns, pages and agents. Cannot approve.",
  manager: "Everything an advisor can do, plus approving content and seeing the whole team's work.",
  board: "Everything a manager can do: oversight of the whole team's work and approving content.",
  admin: "Everything a manager can do, plus managing people, models, integrations and automations.",
};

export default async function UsersPage({ searchParams }: PageProps<"/users">) {
  const { supabase, profile } = await requireProfile();
  if (!can(profile, "users.manage")) notFound();
  const { ok, error } = await searchParams;

  const [{ data: people }, { data: invites }] = await Promise.all([
    supabase.from("profiles").select("id, email, full_name, title, role, active, created_at, deactivated_at").order("created_at"),
    supabase.from("invitations").select("email, role, created_at").is("accepted_at", null).order("created_at", { ascending: false }),
  ]);
  const host = (await headers()).get("host") ?? "";
  const signUpLink = `${host.startsWith("localhost") || host.startsWith("127.") ? "http" : "https"}://${host}/login?mode=signup`;

  return (
    <div className="min-w-0 space-y-4">
      <div>
        <h1 className="text-2xl font-semibold text-brand">People</h1>
        <p className="mt-1 max-w-3xl text-sm text-slate-600">
          Only people you invite can create an account. Deactivating someone cuts off their access at once and keeps
          everything they made.
        </p>
      </div>
      <Notice ok={ok} error={error} />

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,400px)]">
        <section className="card min-w-0">
          <h2 className="font-semibold text-brand">Accounts</h2>
          <ul className="mt-3 divide-y divide-slate-100">
            {(people ?? []).map((person) => (
              <li key={person.id} className="flex flex-wrap items-center gap-3 py-3">
                <div className="mr-auto min-w-0">
                  <p className="truncate font-medium text-slate-900">
                    {person.full_name || person.email}
                    {person.id === profile.id && <span className="ml-2 text-xs font-normal text-slate-500">(you)</span>}
                    {!person.active && (
                      <span className="ml-2 rounded bg-red-100 px-1.5 py-0.5 text-xs font-medium text-red-800">Deactivated</span>
                    )}
                  </p>
                  <p className="truncate text-xs text-slate-500">
                    {person.email}
                    {person.title ? ` · ${person.title}` : ""} · joined {day.format(new Date(person.created_at))}
                  </p>
                </div>
                <form action={updateUser} className="flex flex-wrap items-center gap-2">
                  <input type="hidden" name="id" value={person.id} />
                  <input type="hidden" name="active" value={String(person.active)} />
                  <select name="role" defaultValue={person.role} aria-label={`Role for ${person.email}`} className="input w-auto py-1.5 capitalize">
                    {ROLES.map((role) => (
                      <option key={role} value={role}>
                        {ROLE_LABELS[role]}
                      </option>
                    ))}
                  </select>
                  <button className="btn-secondary">Save role</button>
                </form>
                <form action={updateUser}>
                  <input type="hidden" name="id" value={person.id} />
                  <input type="hidden" name="role" value={person.role} />
                  <input type="hidden" name="active" value={String(!person.active)} />
                  <button className={person.active ? "btn-danger" : "btn-secondary"}>{person.active ? "Deactivate" : "Reactivate"}</button>
                </form>
              </li>
            ))}
          </ul>
        </section>

        <div className="min-w-0 space-y-4">
          <form action={inviteUser} className="card space-y-4">
            <h2 className="font-semibold text-brand">Invite someone</h2>
            <div>
              <label className="label" htmlFor="email">
                Their email
              </label>
              <input id="email" name="email" type="email" className="input" required />
            </div>
            <div>
              <label className="label" htmlFor="role">
                Role
              </label>
              <select id="role" name="role" className="input capitalize" defaultValue="advisor">
                {ROLES.map((role) => (
                  <option key={role} value={role}>
                    {ROLE_LABELS[role]}
                  </option>
                ))}
              </select>
              <ul className="hint space-y-1">
                {ROLES.map((role) => (
                  <li key={role}>
                    <span className="font-medium">{ROLE_LABELS[role]}:</span> {ROLE_HELP[role]}
                  </li>
                ))}
              </ul>
            </div>
            <button className="btn w-full">Invite</button>
          </form>

          <section className="card min-w-0">
            <h2 className="font-semibold text-brand">Waiting to join</h2>
            {!invites?.length ? (
              <p className="mt-2 text-sm text-slate-500">No open invitations.</p>
            ) : (
              <ul className="mt-2 divide-y divide-slate-100 text-sm">
                {invites.map((invite) => (
                  <li key={invite.email} className="flex flex-wrap items-center gap-2 py-2">
                    <span className="mr-auto min-w-0 truncate text-slate-900">
                      {invite.email} <span className="text-xs capitalize text-slate-500">· {ROLE_LABELS[invite.role as Role] ?? invite.role}</span>
                    </span>
                    <form action={revokeInvite}>
                      <input type="hidden" name="email" value={invite.email} />
                      <button className="btn-danger !py-1 !text-xs">Withdraw</button>
                    </form>
                  </li>
                ))}
              </ul>
            )}
            <p className="mt-3 text-xs text-slate-500">
              The hub does not email invitations yet. Send each person this link and ask them to sign up with the email
              you invited:
              <code className="mt-1 block break-all rounded bg-slate-100 px-2 py-1">{signUpLink}</code>
            </p>
          </section>
        </div>
      </div>
    </div>
  );
}
