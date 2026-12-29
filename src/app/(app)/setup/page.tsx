import Link from "next/link";
import { redirect } from "next/navigation";
import { CopyText } from "@/components/copy-text";
import { requireProfile } from "@/lib/auth";
import { listModels, listProvidersWithStatus } from "@/lib/models";
import { can } from "@/lib/policy";
import { loadReminders } from "@/lib/reminders";
import { setupGuides } from "@/lib/setup-guide";
import { expired, isSocial, socialAccount, socialCallbackUrl } from "@/lib/social";
import { createAdminClient } from "@/lib/supabase/admin";
import { videoReady } from "@/lib/videos";

const requestTime = () => Date.now();

type State = { label: string; done?: boolean; half?: boolean };

export default async function SetupPage({ searchParams }: PageProps<"/setup">) {
  const { open } = await searchParams;
  const { supabase, profile } = await requireProfile();
  if (!can(profile, "integrations.manage")) redirect("/");
  const admin = createAdminClient();
  const [{ data: connectedIds }, providers, models, docs, admins, video, reminders] = await Promise.all([
    supabase.rpc("connected_integrations"),
    listProvidersWithStatus(supabase),
    listModels(supabase, true, "chat"),
    supabase.from("kb_documents").select("id", { count: "exact", head: true }),
    supabase.from("profiles").select("id", { count: "exact", head: true }).eq("role", "admin").eq("active", true),
    videoReady(supabase),
    admin ? loadReminders(admin, requestTime()) : [],
  ]);
  const connected = new Set(((connectedIds ?? []) as (string | { id: string })[]).map((c) => (typeof c === "string" ? c : c.id)));
  const provider = providers.find((p) => p.id === models[0]?.provider_id);

  const stateOf = async (id: string): Promise<State> => {
    if (id === "ai") return provider && provider.keySource !== "missing" ? { label: "Key saved", done: true } : { label: "To do" };
    if (id === "claude" || id === "video") {
      const preset = id === "claude" ? "anthropic" : "google";
      const ready = providers.some((p) => p.preset === preset && p.keySource !== "missing") && (id === "claude" || video);
      return ready ? { label: "Connected", done: true } : { label: "Optional" };
    }
    if (id === "knowledge") return docs.count ? { label: `${docs.count} added`, done: true } : { label: "To do" };
    if (id === "admins") return (admins.count ?? 0) > 1 ? { label: `${admins.count} admins`, done: true } : { label: "To do" };
    if (!connected.has(id)) return { label: "To do" };
    if (!isSocial(id)) return { label: "Connected", done: true };
    const account = await socialAccount(id);
    if (!account) return { label: "Now press Sign in", half: true };
    return expired(account) ? { label: "Sign in again", half: true } : { label: `Signed in to ${account.accountName}`, done: true };
  };
  const guides = await Promise.all(setupGuides(socialCallbackUrl()).map(async (guide) => ({ ...guide, state: await stateOf(guide.id) })));
  const done = guides.filter((g) => g.state.done).length;

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-brand">Setup guide</h1>
        <p className="mt-1 text-sm text-slate-600">
          Everything needed to connect SAVI&apos;s accounts, one step at a time. No code. Do them in any order, and skip what SAVI does not use. {done} of {guides.length} done.
        </p>
      </div>
      {reminders.map((r) => (
        <p key={r.id} className="rounded-md border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          {r.text}{" "}
          <Link className="underline" href={`/integrations?open=${r.id}#${r.id}`}>
            Open its card
          </Link>
        </p>
      ))}
      <div className="space-y-3">
        {guides.map((guide) => (
          <details key={guide.id} id={guide.id} open={open === guide.id} className="card scroll-mt-24">
            <summary className="flex cursor-pointer flex-wrap items-center gap-3">
              <span className="font-semibold text-brand">{guide.title}</span>
              <span
                className={`ml-auto rounded-full px-2 py-0.5 text-xs font-medium ${
                  guide.state.done ? "bg-emerald-100 text-emerald-800" : guide.state.half ? "bg-amber-100 text-amber-900" : "bg-slate-100 text-slate-700"
                }`}
              >
                {guide.state.label}
              </span>
              <span className="w-full text-sm text-slate-600">{guide.why}</span>
            </summary>
            <div className="mt-4 space-y-4 border-t border-slate-200 pt-4 text-sm text-slate-700">
              <div>
                <h2 className="font-semibold text-slate-900">Have ready</h2>
                <ul className="mt-1 list-disc space-y-1 pl-5">
                  {guide.ready.map((item) => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
              </div>
              <div>
                <h2 className="font-semibold text-slate-900">Steps</h2>
                <ol className="mt-1 list-decimal space-y-4 pl-5">
                  {guide.steps.map((step) => (
                    <li key={step.text} className="space-y-2">
                      <p>{step.text}</p>
                      {step.copy?.map((c) => <CopyText key={c.value} {...c} />)}
                      {step.link &&
                        (step.link.href.startsWith("/") ? (
                          <Link className="btn-secondary !py-1 !text-xs" href={step.link.href} target="_blank">
                            {step.link.label}
                          </Link>
                        ) : (
                          <a className="btn-secondary !py-1 !text-xs" href={step.link.href} target="_blank" rel="noreferrer">
                            {step.link.label}
                          </a>
                        ))}
                    </li>
                  ))}
                </ol>
              </div>
              {guide.trouble && (
                <div>
                  <h2 className="font-semibold text-slate-900">If something goes wrong</h2>
                  <ul className="mt-1 list-disc space-y-1 pl-5">
                    {guide.trouble.map((item) => (
                      <li key={item}>{item}</li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          </details>
        ))}
      </div>
      <p className="text-sm text-slate-600">
        These companies rename their buttons now and then. If a name here does not match what you see, look for the closest one. Keys go only on the cards in this hub: never send one by email or chat.
      </p>
    </div>
  );
}
