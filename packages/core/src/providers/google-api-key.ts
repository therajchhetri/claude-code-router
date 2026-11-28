// Google AI Studio issues API keys with two prefixes: the older `AIza` keys and the newer `AQ.` keys.
// Anything else (for example an OAuth access token such as `ya29.`) is not an API key.
export function isGoogleAiStudioApiKey(value: string | undefined): boolean {
  return Boolean(value && (value.startsWith("AIza") || value.startsWith("AQ.")));
}
