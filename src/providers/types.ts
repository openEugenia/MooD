/** What the providers have in common: the requests of a conversation, and their answers. */
import type { z } from "zod";

export type Effort = "low" | "medium" | "high" | "xhigh" | "max";

export interface ChatMessage {
  role: "user" | "assistant";
  content: string;
}

export interface GenerateRequest {
  /** Role of the model, and instructions that hold for the whole conversation. */
  system?: string;
  messages: ChatMessage[];
  maxTokens?: number;
  /** Reasoning depth, for models that support it. */
  effort?: Effort;
  /** Caches the conversation prefix (multi-turn discussions). */
  cache?: boolean;
  signal?: AbortSignal;
}

export interface JsonRequest<T> extends GenerateRequest {
  /** Schema of the structured output, validated client-side. */
  schema: z.ZodType<T>;
  /** JSON Schema to send to the model, when it is not the one of `schema`. */
  jsonSchema?: Record<string, unknown>;
  /** Short name of the format (used by OpenAI-compatible APIs). */
  name: string;
  /**
   * Receives the answer as a stream: for a long answer, the connection stays
   * active while the model thinks and writes, instead of waiting minutes for a response.
   */
  stream?: boolean;
}

export type ProviderKind = "anthropic" | "openai" | "ollama";

/**
 * Reasoning of a model that supports it (OpenAI-compatible `reasoning_effort`): `none` turns it
 * off (Mistral Small 4), `low` keeps it short (Mistral Large 4). Not sent when absent.
 */
export type ReasoningEffort = "none" | "low" | "medium" | "high";

export interface ProviderInfo {
  kind: ProviderKind;
  label: string;
  model: string;
  /** The model runs on the user's device or local network. */
  local: boolean;
}

export interface ModelProvider {
  readonly info: ProviderInfo;
  /** Complete text answer. */
  complete(request: GenerateRequest): Promise<string>;
  /** Streamed answer (text fragments). */
  stream(request: GenerateRequest): AsyncIterable<string>;
  /** Structured JSON output, validated by the schema. */
  json<T>(request: JsonRequest<T>): Promise<T>;
  /** Number of input tokens (an estimate if the provider cannot count). */
  countTokens(request: GenerateRequest): Promise<number>;
  /** Embedding vectors, in the order of the texts (OpenAI-compatible providers). */
  embed?(texts: string[], signal?: AbortSignal): Promise<number[][]>;
  /** Text of a recording (OpenAI-compatible providers with a transcription model). */
  transcribe?(audio: Blob, options?: TranscribeOptions): Promise<string>;
}

export interface TranscribeOptions {
  /** File name of the recording (its extension tells its format). */
  name?: string;
  /** Language spoken (ISO 639-1), when known: otherwise detected. */
  language?: string;
  signal?: AbortSignal;
}

/** Configuration of a provider, as the user enters it. */
export interface ProviderConfig {
  kind: ProviderKind;
  model: string;
  /** Not needed by a local server. */
  apiKey?: string;
  /** Address of the API: by default, the one of Anthropic, of OpenAI, or of Ollama on this device. */
  baseUrl?: string;
  /** Name shown to the user. */
  label?: string;
  /** OpenAI-compatible providers: reasoning of the model, if it supports it. */
  reasoningEffort?: ReasoningEffort;
}
