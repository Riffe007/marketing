import { notFound } from "next/navigation";
import { requireProfile } from "@/lib/auth";
import { usableModels } from "@/lib/models";
import { can } from "@/lib/policy";
import type { Site } from "@/lib/sites";
import { Builder } from "./builder";

export default async function SitePage({ params }: PageProps<"/sites/[id]">) {
  const { id } = await params;
  const { supabase, profile } = await requireProfile();
  const { data } = await supabase.from("sites").select("*").eq("id", id).maybeSingle();
  const site = data as Site | null;
  if (!site) notFound();
  const models = await usableModels(supabase, "chat", profile.id);
  const { data: othersCanApprove } = await supabase.rpc("other_approver_exists");
  const isOwner = site.owner_id === profile.id;

  return (
    <Builder
      site={site}
      userId={profile.id}
      isOwner={isOwner}
      // Publishing your own page needs someone else once a second approver exists.
      canApprove={can(profile, "content.approve") && !(isOwner && Boolean(othersCanApprove))}
      models={models.map((m) => ({ id: m.id, label: m.label }))}
    />
  );
}
