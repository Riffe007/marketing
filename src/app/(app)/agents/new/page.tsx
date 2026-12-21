import { AgentForm } from "@/components/agent-form";
import { Notice } from "@/components/notice";
import { AGENT_TEMPLATES } from "@/lib/agent-templates";
import { requireProfile } from "@/lib/auth";
import { usableModels } from "@/lib/models";
import { loadToolbox } from "@/lib/tools";

export default async function NewAgentPage({ searchParams }: PageProps<"/agents/new">) {
  const { supabase, profile } = await requireProfile();
  const { template: templateId, error } = await searchParams;
  const template = AGENT_TEMPLATES.find((t) => t.id === templateId);

  const [models, toolbox] = await Promise.all([usableModels(supabase, "chat", profile.id), loadToolbox(supabase)]);

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-brand">New agent</h1>
        <p className="mt-1 text-sm text-slate-600">
          Three steps, no code. You can change any of it later.
        </p>
      </div>
      <Notice error={error} />
      <AgentForm
        agent={{
          name: template?.name ?? "",
          description: template?.description ?? "",
          emoji: template?.emoji ?? "🤖",
          color: template?.color ?? "navy",
          instructions: template?.instructions ?? "",
          model_id: "",
          tools: template?.tools ?? ["search_knowledge_base", "find_entities", "explore_entity", "describe_ontology"],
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
    </div>
  );
}
