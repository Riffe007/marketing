import Link from "next/link";
import { requestPasswordReset, signIn, signUp } from "./actions";

export default async function LoginPage({ searchParams }: PageProps<"/login">) {
  const { error, message, mode, invite, email } = await searchParams;
  const creating = mode === "signup";
  const resetting = mode === "reset";
  const inviteToken = typeof invite === "string" ? invite : "";
  const invitedEmail = typeof email === "string" ? email : "";

  return (
    <main className="flex flex-1 items-center justify-center px-4 py-12">
      <div className="w-full max-w-sm">
        <div className="mb-6 text-center">
          {/* The logo is shown as supplied, on white, since its navy lettering needs a light background. */}
          <div className="mx-auto mb-5 w-fit rounded-2xl bg-white px-5 py-3 shadow-lg">
            {/* eslint-disable-next-line @next/next/no-img-element -- a small static brand image */}
            <img
              src="/savi-logo.webp"
              alt="SAVI: Strategic Alliance for Veteran Integration. Getting Veterans the Benefits they Deserve."
              width={240}
              height={100}
              className="h-auto w-60"
            />
          </div>
          <h1 className="text-2xl font-semibold text-brand">Marketing Hub</h1>
          <p className="mt-2 text-sm text-slate-600">
            {creating
              ? "Create your account with the email you were invited with."
              : resetting
                ? "Enter your email and we will send you a link to choose a new password."
                : "Sign in to your account."}
          </p>
        </div>

        {/* One action per screen, so pressing Enter always does what the button says. */}
        {creating && !inviteToken ? (
          <div className="card space-y-3 text-sm text-slate-700">
            {typeof error === "string" && (
              <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">
                {error}
              </p>
            )}
            <p>
              To create an account, open the link in your invitation email. Each invitation has its own private link.
            </p>
            <p>No email? Ask a SAVI admin to resend your invitation.</p>
          </div>
        ) : (
          <form action={creating ? signUp : resetting ? requestPasswordReset : signIn} className="card space-y-4">
            {inviteToken && <input type="hidden" name="invite" value={inviteToken} />}
            {typeof error === "string" && (
              <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">
                {error}
              </p>
            )}
            {typeof message === "string" && (
              <p className="rounded-md bg-emerald-50 px-3 py-2 text-sm text-emerald-800">{message}</p>
            )}
            {creating && (
              <div>
                <label className="label" htmlFor="full_name">
                  Your name
                </label>
                <input className="input" id="full_name" name="full_name" autoComplete="name" maxLength={100} required />
              </div>
            )}
            <div>
              <label className="label" htmlFor="email">
                Email
              </label>
              <input
                className="input"
                id="email"
                name="email"
                type="email"
                autoComplete="email"
                defaultValue={creating ? invitedEmail : undefined}
                readOnly={creating && Boolean(invitedEmail)}
                required
              />
            </div>
            {!resetting && (
              <div>
                <label className="label" htmlFor="password">
                  Password
                </label>
                <input
                  className="input"
                  id="password"
                  name="password"
                  type="password"
                  autoComplete={creating ? "new-password" : "current-password"}
                  minLength={8}
                  required
                />
                {creating && <p className="hint">At least 8 characters.</p>}
              </div>
            )}
            <button className="btn w-full">{creating ? "Create account" : resetting ? "Send reset link" : "Sign in"}</button>
            {!creating && !resetting && (
              <p className="text-center text-sm">
                <Link href="/login?mode=reset" className="text-slate-600 underline">
                  Forgot your password?
                </Link>
              </p>
            )}
          </form>
        )}

        <p className="mt-4 text-center text-sm text-slate-600">
          {creating || resetting ? (
            <>
              {resetting ? "Remembered it?" : "Already have an account?"}{" "}
              <Link href="/login" className="font-medium text-brand underline">
                Sign in
              </Link>
            </>
          ) : (
            <>
              New here? Open the link in your invitation email to create your account.
            </>
          )}
        </p>
      </div>
    </main>
  );
}
