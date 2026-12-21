import Link from "next/link";
import { AgentGlyph } from "@/components/agent-icon";
import { saveAgent } from "@/app/(app)/platform-actions";
import { AGENT_EMOJIS, ICON_COLORS } from "@/lib/apps";
import type { ToolGroup } from "@/lib/tools";

export type AgentValues = {
  id?: string;
  name: string;
  description: string;
  emoji: string;
  color: string;
  instructions: string;
  model_id: string;
  tools: string[];
};

type Props = {
  agent: AgentValues;
  models: { id: string; label: string }[];
  groups: ToolGroup[];
  tools: { name: string; label: string; sideEffect?: boolean; groupId: string | null }[];
};

export function AgentForm({ agent, models, groups, tools: allTools }: Props) {

  return (
    <form action={saveAgent} className="space-y-6">
      {agent.id && <input type="hidden" name="id" value={agent.id} />}

      <section className="card space-y-4">
        <h2 className="font-semibold text-brand">1. Name and icon</h2>
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className="label" htmlFor="name">
              Name
            </label>
            <input id="name" name="name" className="input" maxLength={60} defaultValue={agent.name} required />
          </div>
          <div>
            <label className="label" htmlFor="description">
              One-line description
            </label>
            <input
              id="description"
              name="description"
              className="input"
              maxLength={200}
              defaultValue={agent.description}
            />
          </div>
        </div>
        <fieldset>
          <legend className="label">Icon</legend>
          <div className="flex flex-wrap gap-2">
            {AGENT_EMOJIS.map((emoji) => (
              <label
                key={emoji}
                className="flex size-10 cursor-pointer items-center justify-center rounded-lg border border-slate-200 text-slate-600 has-checked:border-[#338ced] has-checked:bg-[#338ced]/15 has-checked:text-white"
              >
                <input
                  type="radio"
                  name="emoji"
                  value={emoji}
                  defaultChecked={agent.emoji === emoji}
                  className="sr-only"
                  aria-label={`Icon ${emoji}`}
                />
                <AgentGlyph emoji={emoji} />
              </label>
            ))}
          </div>
        </fieldset>
        <fieldset>
          <legend className="label">Color</legend>
          <div className="flex flex-wrap gap-2">
            {Object.entries(ICON_COLORS).map(([name, colors]) => (
              <label
                key={name}
                className="size-8 cursor-pointer rounded-full ring-offset-2 ring-offset-[#0d1a33] has-checked:ring-2 has-checked:ring-white"
                style={{ background: colors[0] }}
              >
                <input
                  type="radio"
                  name="color"
                  value={name}
                  defaultChecked={agent.color === name}
                  className="sr-only"
                  aria-label={`Color ${name}`}
                />
              </label>
            ))}
          </div>
        </fieldset>
      </section>

      <section className="card space-y-4">
        <h2 className="font-semibold text-brand">2. What should it do?</h2>
        <div>
          <label className="label" htmlFor="instructions">
            Instructions
          </label>
          <textarea
            id="instructions"
            name="instructions"
            className="input min-h-44 leading-relaxed"
            placeholder="Describe the job in plain language, the way you would brief a new volunteer: what to do, in what order, and what a good result looks like."
            defaultValue={agent.instructions}
            required
          />
          <p className="hint">
            SAVI&apos;s voice and accuracy rules are always applied, so you do not need to repeat them.
          </p>
        </div>
        <div className="max-w-sm">
          <label className="label" htmlFor="model_id">
            Model
          </label>
          <select id="model_id" name="model_id" className="input" defaultValue={agent.model_id}>
            <option value="">Use the default model</option>
            {models.map((m) => (
              <option key={m.id} value={m.id}>
                {m.label}
              </option>
            ))}
          </select>
        </div>
      </section>

      <section className="card space-y-4">
        <div>
          <h2 className="font-semibold text-brand">3. What can it use?</h2>
          <p className="mt-1 text-sm text-slate-600">
            Tick the tools this agent is allowed to use. Tools marked “needs approval” send, post
            or create things outside the hub, so the agent always shows you exactly what it would
            send and waits for your go-ahead.
          </p>
        </div>
        {groups.map((group) => {
          const tools = allTools.filter((t) => t.groupId === group.id);
          if (!tools.length) return null;
          return (
            <fieldset key={group.id ?? "builtin"}>
              <legend className="label">
                {group.name}
                {!group.ready && (
                  <span className="ml-2 font-normal text-slate-500">
                    not connected yet (
                    <Link href="/integrations" className="underline">
                      Integrations
                    </Link>
                    )
                  </span>
                )}
              </legend>
              <div className="grid gap-2 sm:grid-cols-2">
                {tools.map((tool) => (
                  <label
                    key={tool.name}
                    className={`flex items-start gap-2 rounded-md border border-slate-200 px-3 py-2 text-sm has-checked:border-brand has-checked:bg-brand/5 ${
                      group.ready ? "cursor-pointer" : "opacity-60"
                    }`}
                  >
                    <input
                      type="checkbox"
                      name="tools"
                      value={tool.name}
                      defaultChecked={agent.tools.includes(tool.name)}
                      className="mt-0.5 accent-brand"
                    />
                    <span>
                      <span className="font-medium text-slate-900">{tool.label}</span>
                      {tool.sideEffect && (
                        <span className="ml-2 rounded bg-amber-100 px-1.5 py-0.5 text-xs font-medium text-amber-900">
                          needs approval
                        </span>
                      )}
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>
          );
        })}
      </section>

      <div className="flex gap-2">
        <button className="btn">{agent.id ? "Save agent" : "Create agent"}</button>
        <Link className="btn-secondary" href={agent.id ? `/agents/${agent.id}` : "/agents"}>
          Cancel
        </Link>
      </div>
    </form>
  );
}
