// Kept apart from models.ts so the "Add a provider" form can use it in the browser.

/**
 * Provider presets for the "Add a provider" form. Claude is called through Anthropic's own SDK
 * (see lib/ai/chat.ts); every other provider through its OpenAI-compatible endpoint, so adding
 * one of those is a single entry here.
 */
export const PROVIDER_PRESETS = [
  {
    id: "openai",
    name: "OpenAI",
    baseUrl: "",
    keyEnv: "OPENAI_API_KEY",
    example: "gpt-5-mini",
    keyHelp: "Create a key at platform.openai.com under API keys.",
  },
  {
    id: "anthropic",
    name: "Anthropic (Claude)",
    baseUrl: "",
    keyEnv: "ANTHROPIC_API_KEY",
    example: "claude-opus-5-5",
    keyHelp: "Create a key at platform.claude.com under API keys. Claude writes and chats; images, video and knowledge search still need OpenAI.",
  },
  {
    id: "google",
    name: "Google (Gemini)",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai/",
    keyEnv: "GEMINI_API_KEY",
    example: "gemini-2.5-flash",
    keyHelp: "Create a key at aistudio.google.com.",
  },
  {
    id: "openrouter",
    name: "OpenRouter",
    baseUrl: "https://openrouter.ai/api/v1",
    keyEnv: "OPENROUTER_API_KEY",
    example: "meta-llama/llama-3.3-70b-instruct",
    keyHelp: "Create a key at openrouter.ai under Keys.",
  },
  {
    id: "custom",
    name: "Other (OpenAI-compatible)",
    baseUrl: "",
    keyEnv: "",
    example: "",
    keyHelp: "Use the key and base URL from the provider's documentation.",
  },
] as const;

/** The providers a person may add their own key for: the known ones, not a custom address. */
export const PERSONAL_PRESETS = PROVIDER_PRESETS.filter((p) => p.id !== "custom");
