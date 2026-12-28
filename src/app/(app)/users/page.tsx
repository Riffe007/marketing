import { notFound } from "next/navigation";
import { CopyInviteLink } from "@/components/copy-invite-link";
import { Notice } from "@/components/notice";
import { CreateAccountForm, ResetPasswordButton } from "@/components/temporary-password";
import { requireProfile } from "@/lib/auth";
import { ROLES, ROLE_LABELS, can, type Role } from "@/lib/policy";
import { inviteUser, resendInvite, revokeInvite, updateUser } from "../user-actions";

const day = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "America/New_York" });
const sentDate = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: "America/New_York" });

const ROLE_HELP: Record<string, string> = {
  advisor: "Creates content, campaigns, pages and agents. Cannot approve.",
  manager: "Everything an advisor can do, plus approving content and seeing the whole team's work.",
  board: "Everything a manager can do: oversight of the whole team's work and approving content.",
  admin: "Everything a manager can do, plus managing people, models, integrations and automations.",
};

export default async function UsersPage({ searchParams }: PageProps<"/users">) {
  const { supabase, profile } = await requireProfile();
  if (!can(profile, "users.manage")) notFound();
  const { ok, error, role: wantedRole } = await searchParams;
  const defaultRole = ROLES.includes(wantedRole as Role) ? (wantedRole as Role) : "advisor";

  const [{ data: people }, { data: invites }] = await Promise.all([
    supabase.from("profiles").select("id, email, full_name, title, role, active, supreme, created_at, deactivated_at").order("created_at"),
    supabase.from("invitations").select("email, role, created_at, sent_at").is("accepted_at", null).order("created_at", { ascending: false }),
  ]);

  return (
    <div className="min-w-0 space-y-4">
      <div>
        <h1 className="text-2xl font-semibold text-brand">People</h1>
        <p className="mt-1 max-w-3xl text-sm text-slate-600">
          Only people you add or invite have an account. Deactivating someone cuts off their access at once and keeps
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
                    {person.supreme && (
                      <span className="ml-2 rounded bg-blue-100 px-1.5 py-0.5 text-xs font-medium text-blue-900">Supreme admin</span>
                    )}
                    {!person.active && (
                      <span className="ml-2 rounded bg-red-100 px-1.5 py-0.5 text-xs font-medium text-red-800">Deactivated</span>
                    )}
                  </p>
                  <p className="truncate text-xs text-slate-500">
                    {person.email}
                    {person.title ? ` · ${person.title}` : ""} · joined {day.format(new Date(person.created_at))}
                  </p>
                </div>
                {(!person.supreme || person.id === profile.id) && (
                  <>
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
                    {person.id !== profile.id && person.active && <ResetPasswordButton id={person.id} email={person.email} />}
                  </>
                )}
              </li>
            ))}
          </ul>
        </section>

        <div className="min-w-0 space-y-4">
          <CreateAccountForm roles={ROLES.map((role) => ({ id: role, label: ROLE_LABELS[role] }))} defaultRole={defaultRole} />

          <form id="invite" action={inviteUser} className="card space-y-4">
            <h2 className="font-semibold text-brand">Invite by email or link</h2>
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
              <select id="role" name="role" className="input capitalize" defaultValue={defaultRole}>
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
                      {invite.email} <span className="text-xs text-slate-500">· {ROLE_LABELS[invite.role as Role] ?? invite.role}</span>
                      <span className="block text-xs text-slate-500">
                        {invite.sent_at ? `Link sent ${sentDate.format(new Date(invite.sent_at))}` : "Not sent yet: use Resend"}
                      </span>
                    </span>
                    <form action={resendInvite}>
                      <input type="hidden" name="email" value={invite.email} />
                      <button className="btn-secondary !py-1 !text-xs">Resend</button>
                    </form>
                    <form action={revokeInvite}>
                      <input type="hidden" name="email" value={invite.email} />
                      <button className="btn-danger !py-1 !text-xs">Withdraw</button>
                    </form>
                    <CopyInviteLink email={invite.email} />
                  </li>
                ))}
              </ul>
            )}
            <p className="mt-3 text-xs text-slate-500">
              Each invitation is emailed with a private link that works for 14 days and only for that person. Resend or
              Copy link makes a new one and cancels the old.
            </p>
          </section>
        </div>
      </div>
    </div>
  );
}
