import { handleAgentRequest } from "@/lib/agent-request";

// Long enough for a full ad or campaign: copy, several images, then the drafts.
export const maxDuration = 300;

/**
 * Chat with the SAVI assistant, grounded in the knowledge base. It can use the
 * built-in tools and every connected app; outside actions wait for approval.
 */
export async function POST(request: Request) {
  return handleAgentRequest(request, null);
}
