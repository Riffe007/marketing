import { requireProfile } from "@/lib/auth";
import { listModels } from "@/lib/models";
import { Chat } from "./chat";

export default async function ChatPage() {
  const { supabase } = await requireProfile();
  const models = await listModels(supabase, true, "chat");
  return <Chat models={models.map((m) => ({ id: m.id, label: m.label }))} />;
}
