import Link from "next/link";
import { notFound } from "next/navigation";
import { ApiConnectionForm } from "@/components/api-connection-form";
import { Notice } from "@/components/notice";
import { requireProfile } from "@/lib/auth";
import { can } from "@/lib/policy";

export default async function NewApiPage({ searchParams }: PageProps<"/integrations/apis/new">) {
  const { profile } = await requireProfile();
  if (!can(profile, "integrations.request")) notFound();
  const isAdmin = can(profile, "integrations.manage");
  const { error } = await searchParams;

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <Link href="/integrations" className="text-sm text-slate-600 hover:text-brand">
        ← Back to integrations
      </Link>
      <div>
        <h1 className="text-2xl font-semibold text-brand">{isAdmin ? "Add an API" : "Request an API"}</h1>
        <p className="mt-1 text-sm text-slate-600">
          Step 1 of 2: where the app lives and how to sign in. Next you will describe what it can do.
          {!isAdmin && " No code needed. It works once an approver approves it."}
        </p>
      </div>
      <Notice error={error} />
      <ApiConnectionForm isAdmin={isAdmin} />
    </div>
  );
}
