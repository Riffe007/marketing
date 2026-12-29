import "server-only";
import { NextResponse } from "next/server";
import { runAgent, type AgentEvent, type Message, type PendingCall } from "@/lib/agent-runner";
import { aiProblem } from "@/lib/ai/errors";
import { passwordChangeNeeded } from "@/lib/api-auth";
import type { Profile } from "@/lib/auth";
import { apiKeyFor } from "@/lib/custom-apis";
import { retrieveContext, type KbMatch } from "@/lib/kb";
import { resolveChat } from "@/lib/models";
import { aiAllowance, approvalsRequired, audit, charsIn, recordUsage, reviewOutgoingText, toolAllowed } from "@/lib/policy";
import { MARKETING_PLAYBOOK } from "@/lib/playbook";
import { SAVI_RULES, advisorBlock } from "@/lib/prompt";
import { getJsonSecret, getSecret } from "@/lib/secrets";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { mustChangePassword } from "@/lib/temp-password";
import { videoReady } from "@/lib/videos";
import { allUsableTools, loadToolbox, usableTools } from "@/lib/tools";

type Incoming = { role: "user" | "assistant"; content: string };

const chatInstructions = (video: boolean) => `You are the SAVI assistant inside the Marketing Hub: a senior nonprofit marketing director, strategist and copywriter in one. Help the advisor plan, write, design and improve SAVI's outreach and marketing, and answer questions about SAVI. If you are asked something outside that, help briefly and say when you are unsure.

You do the work, not just describe it. Before writing anything about SAVI's programs, events, results or offers, call search_knowledge_base for the facts you need (program status, figures, dates, links), unless the reference material below already covers them.

When asked for a campaign, deliver it end to end:
1. A short brief: goal, audience, insight, core message, call to action, channels, dates and KPI. State any assumptions.
2. create_campaign with the name, goal, audience, key message, channels and dates.
3. Every piece of copy for each channel and step of the calendar, written to the playbook. Make an image for each visual piece with generate_image.
4. save_draft for each piece, passing its campaign_id and image_id, with a scheduled date in the title or notes where the calendar sets one.
5. A landing page with create_landing_page when the campaign needs somewhere to send people, using the images you made.
6. Finish with a short summary: what was made, the calendar, the links (campaign, library, page), the placeholders the advisor must fill, and what to do next.

When asked for a single ad, post or email, deliver the finished piece with variants for the hook or subject line, an image if it suits, and save it. When asked to improve something, say what you changed and why in one or two lines.

Only schedule pieces (schedule_draft) or send them for approval (submit_for_review) when the advisor asks. ${video ? "Videos take minutes: start them with create_video and say they will appear on the Video screen." : "The hub has no video model connected: when a video would help, write the script instead."} Use read_results to ground recommendations in what has worked. Everything you make is a draft; nothing is published until it goes through review and approval. Use the tools of connected apps when the advisor asks for something in those apps.`;

/** How to use the knowledge tools; added whenever an agent or the chat has any of them. */
const KNOWLEDGE_GUIDANCE = `Using SAVI's knowledge: for questions about specific programs, benefits, eligibility, partners or events, first find the things involved (find_entities), then explore them (explore_entity) to see how they connect, and use search_knowledge_base for exact wording. Cite the source document for every fact you use. Facts marked unconfirmed were read by AI and not yet checked by a person: never state an eligibility rule or a benefit amount from an unconfirmed fact without saying it should be checked. Never invent facts that are not in the results; use a [placeholder] instead.`;

/**
 * Handles a request to an agent, or to the chat when `agentId` is null: a new
 * message, or the advisor's decision on actions held for approval. Streams
 * the run's events as newline-delimited JSON.
 */
export async function handleAgentRequest(request: Request, agentId: string | null) {
  const startedAt = Date.now();
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  if (mustChangePassword(user)) return passwordChangeNeeded();

  const body = await request.json().catch(() => null);

  // Either a new message, or the advisor's answer to a paused run.
  let conversation: Message[];
  let resume: { pending: PendingCall[]; approved: Record<string, boolean> } | undefined;

  if (body?.resume) {
    const runId = String(body.resume.runId ?? "");
    // Deleting the row is what claims it, so a repeated or double-clicked
    // approval finds nothing and cannot carry out the action twice.
    let claim = supabase.from("agent_pending_runs").delete().eq("id", runId).eq("user_id", user.id);
    claim = agentId ? claim.eq("agent_id", agentId) : claim.is("agent_id", null);
    const { data: claimed } = await claim.select("conversation, pending, created_at");
    const run = claimed?.[0];
    if (!run) {
      return NextResponse.json(
        { error: "This request was already answered or is no longer available." },
        { status: 409 },
      );
    }
    if (Date.now() - new Date(run.created_at).getTime() > 24 * 60 * 60 * 1000) {
      return NextResponse.json({ error: "This request is more than a day old. Ask again." }, { status: 409 });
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
      return NextResponse.json({ error: "Type a message first." }, { status: 400 });
    }
    conversation = messages;
  }

  let agent: { name: string; instructions: string; model_id: string | null; tools: string[] | null } | null;
  if (agentId) {
    const { data } = await supabase.from("agents").select("*").eq("id", agentId).maybeSingle();
    agent = data;
    if (!agent) return NextResponse.json({ error: "Agent not found" }, { status: 404 });
  } else {
    agent = {
      name: "SAVI assistant",
      instructions: chatInstructions(await videoReady(supabase)),
      model_id: typeof body?.modelId === "string" ? body.modelId : null,
      tools: null,
    };
  }

  // A deactivated account cannot read its own profile, so a missing one means no access.
  const { data: profileRow } = await supabase.from("profiles").select("*").eq("id", user.id).maybeSingle();
  if (!profileRow?.active) return NextResponse.json({ error: "This account does not have access." }, { status: 403 });
  const profile = profileRow as Profile;

  const actor = { id: user.id, role: profile.role };
  const overLimit = await aiAllowance(actor);
  if (overLimit) return NextResponse.json({ error: overLimit }, { status: 429 });
  const lastMessage = conversation[conversation.length - 1];
  if (!resume && typeof lastMessage.content === "string") {
    const review = reviewOutgoingText(lastMessage.content, actor);
    if (review.blocked) return NextResponse.json({ error: review.blocked }, { status: 422 });
  }

  try {
    const resolved = await resolveChat(supabase, agent.model_id);

    const toolbox = await loadToolbox(supabase);
    // The chat may use everything that is connected; an agent only what it was given.
    // Tools that publish as SAVI are only offered to approvers.
    const tools = (agentId ? usableTools(toolbox, agent.tools ?? []) : allUsableTools(toolbox)).filter((tool) =>
      toolAllowed(actor, tool),
    );

    // Settings and credentials for just the connections these tools use.
    // Integration settings are admin-only rows, so they are read with the
    // service role; credentials come from encrypted storage. MCP apps fetch
    // their own key when called.
    const configs = new Map<string, Record<string, string>>();
    const reader = createAdminClient() ?? supabase;
    for (const groupId of new Set(tools.map((t) => t.groupId))) {
      if (!groupId || groupId.startsWith("mcp:")) continue;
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

    // The chat is grounded in the knowledge base on every new message. Retrieval
    // is best-effort: an answer without references is better than none.
    let context: KbMatch[] = [];
    if (!agentId && !resume && typeof lastMessage.content === "string") {
      try {
        context = await retrieveContext(supabase, lastMessage.content);
      } catch (error) {
        console.error("Knowledge base retrieval failed", error);
      }
    }

    const system = [
      SAVI_RULES,
      MARKETING_PLAYBOOK,
      agentId
        ? `You are "${agent.name}", an assistant agent inside SAVI's Marketing Hub, working for the advisor below.\n\nYour instructions:\n${agent.instructions}`
        : agent.instructions,
      advisorBlock(profile),
      context.length
        ? `Reference material from SAVI's knowledge base (use what is relevant):\n\n${context
            .map((c, i) => `[${i + 1}] From "${c.title}":\n${c.content}`)
            .join("\n\n")}`
        : "",
      tools.some((tool) => ["search_knowledge_base", "find_entities", "explore_entity"].includes(tool.name))
        ? KNOWLEDGE_GUIDANCE
        : "",
      tools.length
        ? "Use your tools when they help. Tools that send, post or create records outside the hub act for real: only use them when the advisor has clearly asked for that action. The advisor is shown exactly what you propose and must approve it before it happens, so prepare the final content in full rather than asking for permission in chat first. Afterwards, say plainly what was and was not done."
        : "You have no tools, so answer directly.",
      "Reply in plain text without markdown formatting.",
    ]
      .filter(Boolean)
      .join("\n\n");

    const auditAgent = agentId ?? undefined;
    const encoder = new TextEncoder();
    const readable = new ReadableStream<Uint8Array>({
      async start(controller) {
        let outputChars = 0;
        let closed = false;
        const emit = (event: AgentEvent) => {
          if (closed) return;
          try {
            controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`));
          } catch {
            // The page was closed; keep going quietly so the records below are still written.
            closed = true;
          }
          if (event.type === "text") outputChars += event.delta.length;
          // Every proposed and completed action passes through here, so this is
          // the single point where agent and chat activity is recorded.
          if (event.type === "approval") {
            void audit(supabase, {
              actorId: user.id,
              type: "agent.action.proposed",
              agentId: auditAgent,
              detail: { runId: event.runId, actions: event.actions, chat: !agentId },
            });
          } else if (event.type === "tool_end") {
            void audit(supabase, {
              actorId: user.id,
              type: "agent.tool.finished",
              agentId: auditAgent,
              detail: { callId: event.id, result: event.summary, chat: !agentId },
              ok: event.ok,
            });
          }
        };
        if (resume) {
          void audit(supabase, {
            actorId: user.id,
            type: "agent.action.decided",
            agentId: auditAgent,
            detail: { calls: resume.pending, approved: resume.approved, chat: !agentId },
          });
        }
        let tokens: { inputTokens?: number; outputTokens?: number } = {};
        try {
          tokens = await runAgent({
            ...resolved,
            system,
            conversation,
            resume,
            tools,
            needsApproval: (tool, args) => approvalsRequired({ actor, tool, args }).length > 0,
            onPause: async (paused, pending) => {
              const { data, error } = await supabase
                .from("agent_pending_runs")
                .insert({ agent_id: agentId, conversation: paused, pending })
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
            // A full ad or campaign takes several steps: copy, images, campaign, drafts.
            maxSteps: agentId ? 8 : 16,
            // Stop spending when the page is closed, and finish inside the 300-second limit.
            signal: request.signal,
            deadline: startedAt + 240_000,
          });
        } catch (error) {
          if (!request.signal.aborted) {
            console.error("Agent run failed", error);
            emit({ type: "error", message: aiProblem(error, profile.role === "admin") ?? "The run failed. Try again, or ask an admin to check the AI settings." });
          }
        } finally {
          void recordUsage(supabase, {
            userId: user.id,
            feature: agentId ? "agent" : "chat",
            model: resolved.model,
            inputChars: system.length + charsIn(conversation),
            outputChars,
            ...tokens,
          });
          emit({ type: "done" });
          if (!closed) {
            try {
              controller.close();
            } catch {
              // Already closed by the browser.
            }
          }
        }
      },
    });

    return new Response(readable, {
      headers: { "Content-Type": "application/x-ndjson; charset=utf-8", "Cache-Control": "no-store" },
    });
  } catch (error) {
    // Setup errors (no model or key configured) are written for people; anything else is not shown.
    console.error("Agent request failed", error);
    const message = error instanceof Error && /admin|Models/.test(error.message) ? error.message : "The run could not start.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
