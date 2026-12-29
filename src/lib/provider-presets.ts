// Kept apart from models.ts so the "Add an AI company" form can use it in the browser.

export type Recommended = { kind: "chat" | "image" | "video"; modelId: string; label: string };

type Preset = {
  id: string;
  name: string;
  baseUrl: string;
  keyEnv: string;
  /** Added with the key, so nobody has to know a model's ID. The first writing one tests the key. */
  recommended: Recommended[];
  keyUrl: string;
  keyHelp: string;
};

/**
 * The AI companies on offer. Claude is called through Anthropic's own SDK (see lib/ai/chat.ts) and
 * Google's videos through its own API (lib/videos.ts); everything else through an OpenAI-compatible
 * endpoint, so adding another of those is a single entry here.
 */
export const PROVIDER_PRESETS: readonly Preset[] = [
  {
    id: "openai",
    name: "OpenAI",
    baseUrl: "",
    keyEnv: "OPENAI_API_KEY",
    recommended: [
      { kind: "chat", modelId: "gpt-6.1-terra", label: "GPT-6.1 Terra (OpenAI)" },
      { kind: "image", modelId: "gpt-image-2.6-sunburst", label: "GPT Image 2.6 Sunburst (OpenAI)" },
    ],
    keyUrl: "https://platform.openai.com/api-keys",
    keyHelp: "Writes, makes images and searches Knowledge.",
  },
  {
    id: "anthropic",
    name: "Anthropic (Claude)",
    baseUrl: "",
    keyEnv: "ANTHROPIC_API_KEY",
    recommended: [
      { kind: "chat", modelId: "claude-opus-5-6", label: "Claude Opus 5.6" },
      { kind: "chat", modelId: "claude-sonnet-5-6", label: "Claude Sonnet 5.6 (lower cost)" },
    ],
    keyUrl: "https://platform.claude.com/settings/keys",
    keyHelp: "Writes, chats and plans. Claude does not make images or videos.",
  },
  {
    id: "google",
    name: "Google (Gemini and video)",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai/",
    keyEnv: "GEMINI_API_KEY",
    recommended: [
      { kind: "chat", modelId: "gemini-helium", label: "Gemini Helium (Google)" },
      { kind: "video", modelId: "gemini-omni-1.2-flash", label: "Gemini Omni 1.2 Flash (Google)" },
    ],
    keyUrl: "https://aistudio.google.com/apikey",
    keyHelp: "Makes videos, and can write. Videos need billing turned on in Google AI Studio.",
  },
  {
    id: "openrouter",
    name: "OpenRouter",
    baseUrl: "https://openrouter.ai/api/v1",
    keyEnv: "OPENROUTER_API_KEY",
    recommended: [],
    keyUrl: "https://openrouter.ai/keys",
    keyHelp: "One account for many companies' writing models. Choose the models after adding it.",
  },
  {
    id: "custom",
    name: "Other (OpenAI-compatible)",
    baseUrl: "",
    keyEnv: "",
    recommended: [],
    keyUrl: "",
    keyHelp: "Use the key and base URL from the company's documentation.",
  },
];

/** What each company can be used for in the hub. */
export const canMake = (preset: string, kind: Recommended["kind"]) =>
  kind === "video" ? preset === "google" : kind === "image" ? preset !== "anthropic" : true;

/** Narrows a company's full list to models for this use. A model can always be typed in instead. */
export function suits(modelId: string, kind: Recommended["kind"]) {
  if (kind === "video") return /omni/i.test(modelId);
  if (kind === "image") return /image/i.test(modelId);
  return !/embed|image|tts|audio|speech|whisper|transcri|moderation|realtime|live|omni|genie|veo|imagen|sora|dall-e|lyria|robotics|aqa/i.test(modelId);
}
