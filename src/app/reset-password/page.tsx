import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { mustChangePassword } from "@/lib/temp-password";
import { setNewPassword } from "../login/actions";

/** Reached from a password-reset email, or after signing in with a temporary password. */
export default async function ResetPasswordPage({ searchParams }: PageProps<"/reset-password">) {
  const { error } = await searchParams;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    redirect(`/login?mode=reset&error=${encodeURIComponent("That link has expired. Ask for a new one below.")}`);
  }

  return (
    <main className="flex flex-1 items-center justify-center px-4 py-12">
      <div className="w-full max-w-sm">
        <h1 className="mb-6 text-center text-2xl font-semibold text-brand">Choose a new password</h1>
        <form action={setNewPassword} className="card space-y-4">
          {typeof error === "string" && (
            <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">
              {error}
            </p>
          )}
          <p className="text-sm text-slate-600">For {user.email}</p>
          {mustChangePassword(user) && (
            <p className="text-sm text-slate-600">You signed in with a temporary password. Choose your own to open the hub.</p>
          )}
          <div>
            <label className="label" htmlFor="password">
              New password
            </label>
            <input
              className="input"
              id="password"
              name="password"
              type="password"
              autoComplete="new-password"
              minLength={8}
              required
            />
            <p className="hint">At least 8 characters.</p>
          </div>
          <button className="btn w-full">Save and continue</button>
        </form>
      </div>
    </main>
  );
}
