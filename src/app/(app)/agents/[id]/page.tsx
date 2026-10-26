import Link from "next/link";
import { notFound } from "next/navigation";
import { ICON_COLORS, iconGradient } from "@/lib/apps";
import { requireProfile } from "@/lib/auth";
import { loadToolbox } from "@/lib/tools";
import { AgentChat } from "@/components/agent-chat";
import { can } from "@/lib/policy";

export default async function AgentPage({ params }: PageProps<"/agents/[id]">) {
  const { id } = await params;
  const { supabase, profile } = await requireProfile();

  const { data: agent } = await supabase.from("agents").select("*").eq("id", id).maybeSingle();
  if (!agent) notFound();

  const canEdit = can(profile, "agent.edit", { ownerId: agent.created_by });
  const toolbox = await loadToolbox(supabase);
  const toolLabels = toolbox.tools.filter((t) => agent.tools?.includes(t.name)).map((t) => t.label);

  return (
    <div className="app-fill mx-auto flex max-w-5xl flex-col gap-3">
      <div className="flex items-start gap-3">
        <span
          className="flex size-14 shrink-0 items-center justify-center rounded-[16px] text-3xl"
          style={{ background: iconGradient(ICON_COLORS[agent.color] ?? ICON_COLORS.navy) }}
          aria-hidden
        >
          {agent.emoji}
        </span>
        <div className="min-w-0 flex-1">
          <h1 className="text-2xl font-semibold text-brand">{agent.name}</h1>
          {agent.description && <p className="text-sm text-slate-600">{agent.description}</p>}
          <p className="mt-1 text-xs text-slate-500">
            {toolLabels.length ? `Can use: ${toolLabels.join(", ")}` : "No tools"}
          </p>
        </div>
        {canEdit && (
          <Link className="btn-secondary shrink-0" href={`/agents/${agent.id}/edit`}>
            Edit
          </Link>
        )}
      </div>
      <AgentChat endpoint={`/api/agents/${agent.id}/run`} name={agent.name} />
    </div>
  );
}
