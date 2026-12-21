import { notFound } from "next/navigation";
import { deleteAgent } from "@/app/(app)/platform-actions";
import { AgentForm } from "@/components/agent-form";
import { Notice } from "@/components/notice";
import { requireProfile } from "@/lib/auth";
import { usableModels } from "@/lib/models";
import { loadToolbox } from "@/lib/tools";
import { can } from "@/lib/policy";

export default async function EditAgentPage({
  params,
  searchParams,
}: PageProps<"/agents/[id]/edit">) {
  const { id } = await params;
  const { error } = await searchParams;
  const { supabase, profile } = await requireProfile();

  const { data: agent } = await supabase.from("agents").select("*").eq("id", id).maybeSingle();
  if (!agent) notFound();
  if (!can(profile, "agent.edit", { ownerId: agent.created_by })) notFound();

  const [models, toolbox] = await Promise.all([usableModels(supabase, "chat", profile.id), loadToolbox(supabase)]);

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <h1 className="text-2xl font-semibold text-brand">Edit {agent.name}</h1>
      <Notice error={error} />
      <AgentForm
        agent={{
          id: agent.id,
          name: agent.name,
          description: agent.description ?? "",
          emoji: agent.emoji,
          color: agent.color,
          instructions: agent.instructions,
          model_id: agent.model_id ?? "",
          tools: agent.tools ?? [],
        }}
        models={models.map((m) => ({ id: m.id, label: m.label }))}
        groups={toolbox.groups}
        tools={toolbox.tools.map((t) => ({
          name: t.name,
          label: t.label,
          sideEffect: t.sideEffect,
          groupId: t.groupId,
        }))}
      />
      <form action={deleteAgent} className="border-t border-slate-200 pt-4">
        <input type="hidden" name="id" value={agent.id} />
        <button className="btn-danger">Delete this agent</button>
      </form>
    </div>
  );
}
