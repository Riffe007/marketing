import { AgentChat } from "@/components/agent-chat";
import { requireProfile } from "@/lib/auth";
import { usableModels } from "@/lib/models";

const STARTERS = [
  "Create a full LinkedIn ad for our next transition workshop, with an image",
  "Plan a two-week Veterans Day campaign with posts and images for each channel",
  "Give me five post ideas for this month",
  "What should I say to a veteran asking where to start?",
];

export default async function ChatPage() {
  const { supabase, profile } = await requireProfile();
  const models = await usableModels(supabase, "chat", profile.id);
  return (
    <AgentChat
      endpoint="/api/chat"
      name="the SAVI assistant"
      title="Chat"
      models={models.map((m) => ({ id: m.id, label: m.label }))}
      starters={STARTERS}
      intro="Ask the SAVI assistant anything, or have it make a full ad or campaign: copy, images and drafts saved to your library. It knows SAVI's voice and the knowledge base. Nothing is published without review, and actions in other apps wait for your approval."
    />
  );
}
