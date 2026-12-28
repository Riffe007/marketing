"use client";

import { useActionState } from "react";
import { createAccount, resetToTemporaryPassword, type TemporaryPasswordResult } from "@/app/(app)/user-actions";

type RoleOption = { id: string; label: string };

/** Shown once: the password is never stored, so it cannot be looked up later. */
function Outcome({ state }: { state: TemporaryPasswordResult }) {
  if (state.error) {
    return (
      <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">
        {state.error}
      </p>
    );
  }
  if (!state.password) return null;
  return (
    <div role="status" className="w-full space-y-1 rounded-md bg-green-50 px-3 py-2 text-sm text-green-900">
      <p>Send these to the person privately. The password is shown only once.</p>
      <p>
        Address: <span className="break-all font-medium">{state.address}</span>
      </p>
      <p>
        Email: <span className="break-all font-medium">{state.email}</span>
      </p>
      <p>
        Temporary password: <code className="select-all break-all font-semibold">{state.password}</code>
      </p>
      <p>They choose their own password when they first sign in.</p>
    </div>
  );
}

/** Creates an account straight away, without an invitation email. */
export function CreateAccountForm({ roles, defaultRole }: { roles: RoleOption[]; defaultRole: string }) {
  const [state, action, pending] = useActionState(createAccount, {});
  return (
    <form action={action} className="card space-y-4">
      <div>
        <h2 className="font-semibold text-brand">Create an account</h2>
        <p className="hint">Makes a temporary password for you to pass on. No email is sent.</p>
      </div>
      <div>
        <label className="label" htmlFor="new-name">
          Their name
        </label>
        <input id="new-name" name="full_name" className="input" maxLength={100} autoComplete="off" />
      </div>
      <div>
        <label className="label" htmlFor="new-email">
          Their email
        </label>
        <input id="new-email" name="email" type="email" className="input" autoComplete="off" required />
      </div>
      <div>
        <label className="label" htmlFor="new-role">
          Role
        </label>
        <select id="new-role" name="role" className="input" defaultValue={defaultRole}>
          {roles.map((role) => (
            <option key={role.id} value={role.id}>
              {role.label}
            </option>
          ))}
        </select>
      </div>
      <button className="btn w-full" disabled={pending}>
        {pending ? "Creating…" : "Create account"}
      </button>
      <Outcome state={state} />
    </form>
  );
}

/** Replaces someone's password with a temporary one, for when they are locked out. */
export function ResetPasswordButton({ id, email }: { id: string; email: string }) {
  const [state, action, pending] = useActionState(resetToTemporaryPassword, {});
  return (
    <form action={action} className={state.password || state.error ? "w-full space-y-2" : ""}>
      <input type="hidden" name="id" value={id} />
      <button className="btn-secondary" disabled={pending} aria-label={`Reset the password for ${email}`}>
        {pending ? "Resetting…" : "Reset password"}
      </button>
      <Outcome state={state} />
    </form>
  );
}
