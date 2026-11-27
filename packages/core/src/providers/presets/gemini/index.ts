import { defaultProviderAccountConfig, type ProviderPreset } from "@ccr/core/providers/presets/types";

export const geminiProviderPreset: ProviderPreset = {
  account: defaultProviderAccountConfig,
  aliases: ["gemini", "google"],
  endpoints: [
    {
      baseUrl: "https://generativelanguage.googleapis.com",
      // Google's OpenAI-compatible endpoint should stay a custom provider.
      excludedPathPrefixes: ["/v1beta/openai"],
      protocols: ["gemini_generate_content", "gemini_interactions"]
    }
  ],
  id: "gemini",
  name: "Google Gemini",
  officialApiKeyPatterns: [
    { flags: "i", source: "^AIza[a-z0-9_-]{20,}$" }
  ],
  websiteUrl: "https://gemini.google.com/"
};
