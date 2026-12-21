export type AgentTemplate = {
  id: string;
  name: string;
  emoji: string;
  color: string;
  description: string;
  instructions: string;
  tools: string[];
};

export const AGENT_TEMPLATES: AgentTemplate[] = [
  {
    id: "event-promoter",
    name: "Event promoter",
    emoji: "📅",
    color: "gold",
    description: "Turns one event into a full set of posts and an invitation email.",
    instructions:
      "When the advisor describes an event, first search the knowledge base for details about it and about SAVI's voice. Then write a LinkedIn post, a Facebook post and an invitation email for it. Save each one to the library as a draft, then give the advisor a short summary with what you saved and any details you had to leave as [placeholders].",
    tools: ["search_knowledge_base", "find_entities", "explore_entity", "describe_ontology", "save_draft"],
  },
  {
    id: "thank-you-writer",
    name: "Thank-you writer",
    emoji: "🙏",
    color: "green",
    description: "Writes personal thank-you emails to donors, volunteers and partners.",
    instructions:
      "Write a warm, specific thank-you email for the person or organization the advisor names. Ask one brief question if you do not know what they did or gave. Keep it under 150 words and avoid generic praise. Save the email to the library as a draft.",
    tools: ["search_knowledge_base", "find_entities", "explore_entity", "describe_ontology", "save_draft"],
  },
  {
    id: "weekly-planner",
    name: "Weekly planner",
    emoji: "🧭",
    color: "teal",
    description: "Reviews your library and proposes what to post this week.",
    instructions:
      "Look at the advisor's library to see what has been drafted, scheduled and posted recently. Propose a posting plan for the coming week: which existing drafts to publish and when, and two or three new topics worth writing about, with a one-line reason for each. Do not write the new pieces unless asked.",
    tools: ["list_library", "search_knowledge_base", "find_entities", "explore_entity", "describe_ontology"],
  },
];
