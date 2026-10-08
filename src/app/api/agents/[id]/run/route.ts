import { NextResponse } from "next/server";
import { runAgent, type AgentEvent, type Message, type PendingCall } from "@/lib/agent-runner";
import type { Profile } from "@/lib/auth";
import { resolveModel } from "@/lib/models";
import { approvalsRequired, audit, charsIn, recordUsage, reviewOutgoingText } from "@/lib/policy";
import { SAVI_RULES, advisorBlock } from "@/lib/prompt";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { apiKeyFor } from "@/lib/custom-apis";
import { getJsonSecret, getSecret } from "@/lib/secrets";
import { loadToolbox, usableTools } from "@/lib/tools";

export const maxDuration = 300;

type Incoming = { role: "user" | "assistant"; content: string };

export async function POST(request: Request, { params }: RouteContext<"/api/agents/[id]/run">) {
  const { id } = await params;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });

  const body = await request.json().catch(() => null);

  // Either a new message for the agent, or the advisor's answer to a paused run.
  let conversation: Message[];
  let resume: { pending: PendingCall[]; approved: Record<string, boolean> } | undefined;

  if (body?.resume) {
    const runId = String(body.resume.runId ?? "");
    // Deleting the row is what claims it, so a repeated or double-clicked
    // approval finds nothing and cannot carry out the action twice.
    const { data: claimed } = await supabase
      .from("agent_pending_runs")
      .delete()
      .eq("id", runId)
      .eq("agent_id", id)
      .eq("user_id", user.id)
      .select("conversation, pending, created_at");
    const run = claimed?.[0];
    if (!run) {
      return NextResponse.json(
        { error: "This request was already answered or is no longer available." },
        { status: 409 },
      );
    }
    if (Date.now() - new Date(run.created_at).getTime() > 24 * 60 * 60 * 1000) {
      return NextResponse.json(
        { error: "This request is more than a day old. Ask the agent again." },
        { status: 409 },
      );
    }
    const decisions = (body.resume.approved ?? {}) as Record<string, unknown>;
    const pending = run.pending as PendingCall[];
    conversation = run.conversation as Message[];
    // Anything not explicitly approved counts as declined.
    resume = {
      pending,
      approved: Object.fromEntries(pending.map((call) => [call.id, decisions[call.id] === true])),
    };
  } else {
    const messages: Incoming[] = (Array.isArray(body?.messages) ? body.messages : [])
      .filter(
        (m: Incoming) =>
          (m?.role === "user" || m?.role === "assistant") && typeof m.content === "string" && m.content,
      )
      .slice(-20)
      .map((m: Incoming) => ({ role: m.role, content: m.content.slice(0, 20000) }));
    if (!messages.length || messages[messages.length - 1].role !== "user") {
      return NextResponse.json({ error: "Send a message for the agent." }, { status: 400 });
    }
    conversation = messages;
  }

  const { data: agent } = await supabase.from("agents").select("*").eq("id", id).maybeSingle();
  if (!agent) return NextResponse.json({ error: "Agent not found" }, { status: 404 });

  const { data: profileRow } = await supabase
    .from("profiles")
    .select("*")
    .eq("id", user.id)
    .maybeSingle();
  const profile = (profileRow ?? { id: user.id, email: user.email ?? "", role: "advisor" }) as Profile;

  const actor = { id: user.id, role: profile.role };
  const lastMessage = conversation[conversation.length - 1];
  if (!resume && typeof lastMessage.content === "string") {
    const review = reviewOutgoingText(lastMessage.content, actor);
    if (review.blocked) return NextResponse.json({ error: review.blocked }, { status: 422 });
  }

  try {
    const resolved = await resolveModel(supabase, agent.model_id);

    const toolbox = await loadToolbox(supabase);
    const tools = usableTools(toolbox, agent.tools ?? []);

    // Settings and credentials for just the connections this agent's tools use.
    // Integration settings are admin-only rows, so they are read with the
    // service role; credentials come from encrypted storage.
    const configs = new Map<string, Record<string, string>>();
    const reader = createAdminClient() ?? supabase;
    for (const groupId of new Set(tools.map((t) => t.groupId))) {
      if (!groupId) continue;
      const api = toolbox.apis.find((a) => apiKeyFor(a.id) === groupId);
      if (api) {
        configs.set(groupId, {
          base_url: api.base_url,
          auth_type: api.auth_type,
          auth_header: api.auth_header ?? "",
          secret: (await getSecret(apiKeyFor(api.id))) ?? "",
        });
      } else {
        const { data: connection } = await reader
          .from("integration_connections")
          .select("config")
          .eq("id", groupId)
          .maybeSingle();
        configs.set(groupId, {
          ...((connection?.config as Record<string, string>) ?? {}),
          ...(await getJsonSecret(`integration:${groupId}`)),
        });
      }
    }

    const system = [
      SAVI_RULES,
      `You are "${agent.name}", an assistant agent inside SAVI's Marketing Hub, working for the advisor below.`,
      `Your instructions:\n${agent.instructions}`,
      advisorBlock(profile),
      tools.length
        ? "Use your tools when they help. Tools that send, post or create records outside the hub act for real: only use them when the advisor has clearly asked for that action. The advisor is shown exactly what you propose and must approve it before it happens, so prepare the final content in full rather than asking for permission in chat first. Afterwards, say plainly what was and was not done."
        : "You have no tools, so answer directly.",
      "Reply in plain text without markdown formatting.",
    ].join("\n\n");

    const encoder = new TextEncoder();
    const readable = new ReadableStream<Uint8Array>({
      async start(controller) {
        let outputChars = 0;
        const emit = (event: AgentEvent) => {
          controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`));
          if (event.type === "text") outputChars += event.delta.length;
          // Every proposed and completed action passes through here, so this is
          // the single point where agent activity is recorded.
          if (event.type === "approval") {
            void audit(supabase, {
              actorId: user.id,
              type: "agent.action.proposed",
              agentId: id,
              detail: { runId: event.runId, actions: event.actions },
            });
          } else if (event.type === "tool_end") {
            void audit(supabase, {
              actorId: user.id,
              type: "agent.tool.finished",
              agentId: id,
              detail: { callId: event.id, result: event.summary },
              ok: event.ok,
            });
          }
        };
        if (resume) {
          void audit(supabase, {
            actorId: user.id,
            type: "agent.action.decided",
            agentId: id,
            detail: { calls: resume.pending, approved: resume.approved },
          });
        }
        try {
          await runAgent({
            ...resolved,
            system,
            conversation,
            resume,
            tools,
            needsApproval: (tool, args) => approvalsRequired({ actor, tool, args }).length > 0,
            onPause: async (paused, pending) => {
              const { data, error } = await supabase
                .from("agent_pending_runs")
                .insert({ agent_id: id, conversation: paused, pending })
                .select("id")
                .single();
              if (error || !data) throw new Error("Could not hold the action for your approval.");
              return data.id;
            },
            contextFor: (tool) => ({
              supabase,
              userId: user.id,
              config: (tool.groupId && configs.get(tool.groupId)) || {},
            }),
            emit,
          });
        } catch (error) {
          console.error("Agent run failed", error);
          emit({ type: "error", message: error instanceof Error ? error.message : "The run failed." });
        } finally {
          void recordUsage(supabase, {
            userId: user.id,
            feature: "agent",
            model: resolved.model,
            inputChars: system.length + charsIn(conversation),
            outputChars,
          });
          emit({ type: "done" });
          controller.close();
        }
      },
    });

    return new Response(readable, {
      headers: { "Content-Type": "application/x-ndjson; charset=utf-8", "Cache-Control": "no-store" },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "The run failed.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
