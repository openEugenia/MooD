/**
 * Providers of models: `@openeugenia/mood/providers`. An app can use them, or give its own objects
 * to the repository.
 */
export * from "./types.ts";
export { isAbortError, ProviderError, type ProviderErrorKind } from "./errors.ts";
export { AnthropicProvider, supportsEffort, supportsServerFallback } from "./anthropic.ts";
export { isLocalUrl, OpenAICompatibleProvider } from "./openai.ts";
export {
  createProvider,
  DEFAULT_OLLAMA_URL,
  DEFAULT_OPENAI_URL,
  selectProvider,
  type ProviderSelection,
  type SelectedProvider,
} from "./create.ts";
export { aiOf, embedderOf, transcriberOf } from "./models.ts";
