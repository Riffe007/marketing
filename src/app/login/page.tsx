import Link from "next/link";
import { signIn, signUp } from "./actions";

export default async function LoginPage({ searchParams }: PageProps<"/login">) {
  const { error, message, mode } = await searchParams;
  const creating = mode === "signup";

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
            {creating ? "Create your account. You need an invitation from a SAVI admin." : "Sign in to your account."}
          </p>
        </div>

        {/* One action per screen, so pressing Enter always does what the button says. */}
        <form action={creating ? signUp : signIn} className="card space-y-4">
          {typeof error === "string" && (
            <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">
              {error}
            </p>
          )}
          {typeof message === "string" && (
            <p className="rounded-md bg-emerald-50 px-3 py-2 text-sm text-emerald-800">{message}</p>
          )}
          <div>
            <label className="label" htmlFor="email">
              Email
            </label>
            <input className="input" id="email" name="email" type="email" autoComplete="email" required />
          </div>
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
          <button className="btn w-full">{creating ? "Create account" : "Sign in"}</button>
        </form>

        <p className="mt-4 text-center text-sm text-slate-600">
          {creating ? (
            <>
              Already have an account?{" "}
              <Link href="/login" className="font-medium text-brand underline">
                Sign in
              </Link>
            </>
          ) : (
            <>
              New here?{" "}
              <Link href="/login?mode=signup" className="font-medium text-brand underline">
                Create an account
              </Link>
            </>
          )}
        </p>
      </div>
    </main>
  );
}
