import Link from "next/link";
import { ICON_COLORS, iconGradient } from "@/lib/apps";
import { AGENT_TEMPLATES } from "@/lib/agent-templates";
import { requireProfile } from "@/lib/auth";

export default async function AgentsPage() {
  const { supabase } = await requireProfile();
  const { data: agents } = await supabase
    .from("agents")
    .select("id, name, description, emoji, color, tools")
    .order("created_at");

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold text-brand">Agents</h1>
          <p className="mt-1 max-w-2xl text-sm text-slate-600">
            An agent is a helper you brief once and reuse. Give it instructions and tools, then ask
            it to do the job whenever you need.
          </p>
        </div>
        <Link className="btn" href="/agents/new">
          New agent
        </Link>
      </div>

      {agents?.length ? (
        <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {agents.map((agent) => (
            <li key={agent.id}>
              <Link href={`/agents/${agent.id}`} className="card flex h-full gap-3 transition-shadow hover:shadow-md">
                <span
                  className="flex size-12 shrink-0 items-center justify-center rounded-[14px] text-2xl"
                  style={{ background: iconGradient(ICON_COLORS[agent.color] ?? ICON_COLORS.navy) }}
                  aria-hidden
                >
                  {agent.emoji}
                </span>
                <span className="min-w-0">
                  <span className="block font-semibold text-slate-900">{agent.name}</span>
                  <span className="block text-sm text-slate-600">{agent.description}</span>
                  <span className="mt-1 block text-xs text-slate-500">
                    {agent.tools.length} tool{agent.tools.length === 1 ? "" : "s"}
                  </span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <div className="card py-10 text-center text-sm text-slate-500">
          No agents yet. Start from a template below, or build one from scratch.
        </div>
      )}

      <section>
        <h2 className="font-semibold text-brand">Start from a template</h2>
        <ul className="mt-3 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {AGENT_TEMPLATES.map((template) => (
            <li key={template.id}>
              <Link
                href={`/agents/new?template=${template.id}`}
                className="card flex h-full gap-3 border-dashed transition-shadow hover:shadow-md"
              >
                <span
                  className="flex size-12 shrink-0 items-center justify-center rounded-[14px] text-2xl"
                  style={{ background: iconGradient(ICON_COLORS[template.color]) }}
                  aria-hidden
                >
                  {template.emoji}
                </span>
                <span>
                  <span className="block font-semibold text-slate-900">{template.name}</span>
                  <span className="block text-sm text-slate-600">{template.description}</span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
