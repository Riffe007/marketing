import { requireProfile } from "@/lib/auth";
import { updateProfile } from "../actions";

export default async function ProfilePage({ searchParams }: PageProps<"/profile">) {
  const { profile } = await requireProfile();
  const { saved, error, welcome } = await searchParams;

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-brand">Your profile</h1>
        <p className="mt-1 text-sm text-slate-600">
          These details are used to write in your voice and sign emails for you.
        </p>
      </div>

      {welcome && (
        <p className="rounded-md bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
          Welcome. Fill in your details so drafts sound like you, then head to Create.
        </p>
      )}
      {saved && (
        <p role="status" className="rounded-md bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
          Profile saved.
        </p>
      )}
      {typeof error === "string" && (
        <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">
          {error}
        </p>
      )}

      <form action={updateProfile} className="card space-y-4">
        <div>
          <label className="label" htmlFor="email">
            Email
          </label>
          <input id="email" className="input bg-slate-50" value={profile.email} readOnly />
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className="label" htmlFor="full_name">
              Full name
            </label>
            <input id="full_name" name="full_name" className="input" defaultValue={profile.full_name ?? ""} />
          </div>
          <div>
            <label className="label" htmlFor="title">
              Title
            </label>
            <input
              id="title"
              name="title"
              className="input"
              placeholder="e.g. Transition Advisor"
              defaultValue={profile.title ?? ""}
            />
          </div>
        </div>
        <div>
          <label className="label" htmlFor="bio">
            Background
          </label>
          <textarea
            id="bio"
            name="bio"
            className="input min-h-24"
            placeholder="A sentence or two: your service, who you work with, what you focus on."
            defaultValue={profile.bio ?? ""}
          />
        </div>
        <div>
          <label className="label" htmlFor="signoff">
            Email sign-off
          </label>
          <textarea
            id="signoff"
            name="signoff"
            className="input min-h-20"
            placeholder={"e.g. In service,\nJordan Lee\nTransition Advisor, SAVI"}
            defaultValue={profile.signoff ?? ""}
          />
        </div>
        <button className="btn">Save profile</button>
      </form>
    </div>
  );
}
