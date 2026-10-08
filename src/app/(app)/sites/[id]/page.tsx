import { notFound } from "next/navigation";
import { requireProfile } from "@/lib/auth";
import { listModels } from "@/lib/models";
import { can } from "@/lib/policy";
import type { Site } from "@/lib/sites";
import { Builder } from "./builder";

export default async function SitePage({ params }: PageProps<"/sites/[id]">) {
  const { id } = await params;
  const { supabase, profile } = await requireProfile();
  const { data } = await supabase.from("sites").select("*").eq("id", id).maybeSingle();
  const site = data as Site | null;
  if (!site) notFound();
  const models = await listModels(supabase, true, "chat");

  return (
    <Builder
      site={site}
      userId={profile.id}
      isOwner={site.owner_id === profile.id}
      canApprove={can(profile, "content.approve")}
      models={models.map((m) => ({ id: m.id, label: m.label }))}
    />
  );
}
