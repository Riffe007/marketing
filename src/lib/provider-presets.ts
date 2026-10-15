// Kept apart from models.ts so the "Add a provider" form can use it in the browser.

/**
 * Provider presets for the "Add a provider" form. Every provider is called
 * through its OpenAI-compatible endpoint, so adding one is a single entry here.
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
    baseUrl: "https://api.anthropic.com/v1/",
    keyEnv: "ANTHROPIC_API_KEY",
    example: "claude-sonnet-5-5",
    keyHelp: "Create a key at console.anthropic.com under API keys.",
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
