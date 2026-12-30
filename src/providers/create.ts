/** Creates a provider from its configuration, and chooses one according to what it will read. */
import { AnthropicProvider } from "./anthropic.ts";
import { ProviderError } from "./errors.ts";
import { OpenAICompatibleProvider } from "./openai.ts";
import type { ModelProvider, ProviderConfig } from "./types.ts";

export const DEFAULT_OLLAMA_URL = "http://localhost:11434/v1";
export const DEFAULT_OPENAI_URL = "https://api.openai.com/v1";

export function createProvider(
  config: ProviderConfig,
  options: { fetch?: typeof fetch } = {},
): ModelProvider {
  switch (config.kind) {
    case "anthropic":
      return new AnthropicProvider({
        ...(config.apiKey ? { apiKey: config.apiKey } : {}),
        model: config.model,
        ...(config.baseUrl ? { baseURL: config.baseUrl } : {}),
        ...(config.label ? { label: config.label } : {}),
        ...(options.fetch ? { fetch: options.fetch } : {}),
      });
    case "ollama":
      return new OpenAICompatibleProvider({
        kind: "ollama",
        baseUrl: config.baseUrl || DEFAULT_OLLAMA_URL,
        model: config.model,
        local: true,
        ...(config.apiKey ? { apiKey: config.apiKey } : {}),
        ...(config.label ? { label: config.label } : {}),
        ...(options.fetch ? { fetch: options.fetch } : {}),
      });
    case "openai": {
      const baseUrl = config.baseUrl || DEFAULT_OPENAI_URL;
      const label = config.label || (isMistralUrl(baseUrl) ? "Mistral" : undefined);
      return new OpenAICompatibleProvider({
        kind: "openai",
        baseUrl,
        model: config.model,
        ...(config.apiKey ? { apiKey: config.apiKey } : {}),
        ...(label ? { label } : {}),
        ...(config.reasoningEffort ? { reasoningEffort: config.reasoningEffort } : {}),
        ...(options.fetch ? { fetch: options.fetch } : {}),
      });
    }
    default:
      throw new ProviderError("config", "Unknown provider.");
  }
}

function isMistralUrl(url: string): boolean {
  try {
    return new URL(url).hostname === "api.mistral.ai";
  } catch {
    return false;
  }
}

export interface ProviderSelection {
  /** Main provider (often remote). */
  main?: ModelProvider | undefined;
  /** Local provider (Ollama…). */
  local?: ModelProvider | undefined;
  /** The user keeps private nodes for a local model. */
  localOnlyForPrivate: boolean;
}

export interface SelectedProvider {
  provider: ModelProvider;
  /** Private content goes to a remote provider: warn the user the first time. */
  sendsPrivateToRemote: boolean;
}

/**
 * Chooses the provider of a task. If a private node takes part in it and the user keeps those for a
 * local model, only the local provider is allowed: without one, the task is refused.
 */
export function selectProvider(
  selection: ProviderSelection,
  involvesPrivate: boolean,
): SelectedProvider {
  if (involvesPrivate && selection.localOnlyForPrivate) {
    const local = selection.local ?? (selection.main?.info.local ? selection.main : undefined);
    if (!local) {
      throw new ProviderError(
        "privacy",
        "This involves private content, which you chose to keep for a local AI, and none is configured (for example Ollama).",
      );
    }
    return { provider: local, sendsPrivateToRemote: false };
  }
  const provider = selection.main ?? selection.local;
  if (!provider) {
    throw new ProviderError("config", "No AI provider is configured.");
  }
  return { provider, sendsPrivateToRemote: involvesPrivate && !provider.info.local };
}
