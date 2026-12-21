import { requireProfile } from "@/lib/auth";
import { usableModels } from "@/lib/models";
import { Generator } from "./generator";
import { can } from "@/lib/policy";

export default async function CreatePage({ searchParams }: PageProps<"/create">) {
  const { supabase, profile } = await requireProfile();
  const { campaign: campaignId } = await searchParams;
  const { data: campaign } =
    typeof campaignId === "string"
      ? await supabase.from("campaigns").select("id, name").eq("id", campaignId).maybeSingle()
      : { data: null };
  const [{ count }, models] = await Promise.all([
    supabase.from("kb_documents").select("id", { count: "exact", head: true }),
    usableModels(supabase, "chat", profile.id),
  ]);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-brand">Create content</h1>
        <p className="mt-1 text-sm text-slate-600">
          Describe what you want to say once, and get a draft for each channel you pick.
        </p>
      </div>
      {!count && (
        <p className="rounded-md border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          The knowledge base is empty, so drafts will use placeholders instead of SAVI-specific
          facts.{" "}
          {can(profile, "knowledge.manage")
            ? "Add SAVI's brand and program documents under Knowledge base."
            : "Ask an admin to add SAVI's brand and program documents."}
        </p>
      )}
      {campaign && (
        <p className="rounded-md bg-brand/5 px-4 py-2 text-sm text-brand">
          Writing for the campaign “{campaign.name}”. Saved drafts are added to it.
        </p>
      )}
      <Generator models={models.map((m) => ({ id: m.id, label: m.label }))} campaign={campaign ?? undefined} />
    </div>
  );
}
