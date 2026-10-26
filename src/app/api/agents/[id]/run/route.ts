import { handleAgentRequest } from "@/lib/agent-request";

export const maxDuration = 300;

/** A message for an agent, or the advisor's decision on actions it is holding for approval. */
export async function POST(request: Request, { params }: RouteContext<"/api/agents/[id]/run">) {
  const { id } = await params;
  return handleAgentRequest(request, id);
}
